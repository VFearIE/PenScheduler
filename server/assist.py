"""Ephemeral developer assistance broker. Run one worker behind verified HTTPS.
No device commands are executed here. No bodies/headers/URLs are logged.
"""
import argparse
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

TTL = 7200
PAIR_TTL = TTL  # Single-use code is bounded by the user-authorized 120-minute session.
LEASE = 20
MAX_COMMAND = 4096
MAX_OUTPUT = 32768
COMMAND_TIMEOUT = 8
MAX_BODY = MAX_OUTPUT * 2 + 2048
MAX_WAIT = 10
LONGPOLL_SLOTS = 16


class Reject(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def require(ok, status=400, message='invalid request'):
    if not ok:
        raise Reject(status, message)


def token():
    return secrets.token_urlsafe(32)


class Broker:
    def __init__(self, operator_token, clock=time.monotonic):
        if len(operator_token) < 43:
            raise ValueError('ASSIST_OPERATOR_TOKEN must have at least 43 characters of random secret')
        self.operator = hashlib.sha256(operator_token.encode()).digest()
        self.clock = clock
        self.lock = threading.RLock()
        self.changed = threading.Condition(self.lock)
        self.waiting = set()
        self.sessions = {}
        self.limits = {}

    def allow(self, key, count, period):
        now = self.clock()
        self.limits = {k: v for k, v in self.limits.items() if v[0] > now}
        # Bound memory even under many source addresses.
        require(key in self.limits or len(self.limits) < 2048, 429, 'rate limit')
        until, used = self.limits.get(key, (now + period, 0))
        require(used < count, 429, 'rate limit')
        self.limits[key] = (until, used + 1)

    def gc(self):
        now = self.clock()
        for sid, s in list(self.sessions.items()):
            if now >= s['expires']:
                del self.sessions[sid]
                self.changed.notify_all()
                continue
            c = s.get('command')
            if c and c['state'] != 'finished':
                until = c.get('delivered', c['created']) + COMMAND_TIMEOUT + 8
                if now >= until:
                    c['state'] = 'finished'
                    s['result'] = dict(command=c['id'], output_hex='', status=124, truncated=False)

    def authenticate(self, bearer, ip):
        if not hmac.compare_digest(hashlib.sha256(bearer.encode()).digest(), self.operator):
            self.allow(('bad-auth', ip), 10, 60)
            self.allow(('bad-auth-global',), 100, 60)
            raise Reject(401, 'unauthorized')

    def device_session(self, data):
        s = self.sessions.get(data.get('session', ''))
        now = self.clock()
        supplied = data.get('token', '')
        require(isinstance(supplied, str), 401, 'session ended')
        current = s is not None and hmac.compare_digest(s['device'], supplied)
        previous = s is not None and now < s.get('previous_until', 0) and hmac.compare_digest(s.get('previous', ''), supplied)
        require(current or previous, 401, 'session ended')
        if current:
            s.pop('previous', None)
            s.pop('previous_until', None)
        board=data.get('board','')
        if isinstance(board,str) and re.fullmatch('[A-Za-z0-9_.-]{1,64}',board):s['board']=board
        raw = data.get('seq', '')
        require(isinstance(raw, str) and re.fullmatch('[1-9][0-9]{0,14}', raw), 400)
        seq = int(raw)
        require(seq > s['seq'], 409, 'replayed request')
        s['seq'] = seq
        s['seen'] = self.clock()
        self.changed.notify_all()
        return s

    def wire(self, s, seq, command=None, remaining=None):
        # Strict fixed line format; never echo command data into UI status.
        c = command or {}
        return '\n'.join(['PSA1', str(seq), s['id'], s['device'], s['code'],
                          str(max(0, int(s['expires'] - self.clock())) if remaining is None else remaining),
                          'paired' if s['paired'] else 'waiting' if self.clock() < s['pair_until'] else 'code_expired',
                          c.get('id', '-'), str(COMMAND_TIMEOUT if c else 0),
                          c.get('hex', '-')]) + '\n'

    def device(self, action, data, ip, metadata=None):
        with self.lock:
            self.gc()
            if action == 'register':
                self.allow(('register', ip), 3, 60)
                self.allow(('register-global',), 60, 60)
                require(len(self.sessions) < 64, 503, 'capacity')
                now = self.clock()
                code = f'{secrets.randbelow(1000000):06d}'
                while any(s['code'] == code for s in self.sessions.values()):
                    code = f'{secrets.randbelow(1000000):06d}'
                sid = token()
                s = dict(id=sid, device=token(), code=code, seq=0, paired=False,
                         expires=now + TTL, pair_until=now + PAIR_TTL, seen=now,
                         developer='', command=None, result=None,board=data.get('board','') if isinstance(data.get('board',''),str) and re.fullmatch('[A-Za-z0-9_.-]{1,64}',data.get('board','')) else '')
                self.sessions[sid] = s
                return self.wire(s, 0)
            raw_wait = data.get('wait', '0') if action == 'poll' else '0'
            require(isinstance(raw_wait, str) and re.fullmatch(r'(?:[0-9]|10)', raw_wait) is not None)
            wait = int(raw_wait)
            s = self.device_session(data)
            seq = s['seq']
            if action == 'stop':
                del self.sessions[s['id']]
                self.changed.notify_all()
                return 'STOPPED\n'
            if action == 'renew':
                s['expires'] = self.clock() + TTL
                s['previous'], s['previous_until'] = s['device'], self.clock() + 30
                s['device'] = token()
                # Renewal keeps the same session and visible pairing code.
                if not s['paired']:
                    s['pair_until'] = s['expires']
                self.changed.notify_all()
                return self.wire(s, seq)
            if action == 'poll':
                # Negotiated wait responses describe remaining TTL at acceptance,
                # not after waiting. This avoids moving the local deadline earlier
                # by ten seconds on every empty response. Old wire is unchanged.
                accepted = self.clock()
                remaining = max(0, int(s['expires'] - accepted)) if wait else None
                if metadata is not None and wait:
                    metadata['X-PenAssist-TTL'] = 'request'
                    metadata['X-PenAssist-Poll'] = 'fallback'
                deadline = time.monotonic() + min(wait, max(0, s['expires'] - accepted))
                admitted = False
                try:
                    while True:
                        self.gc()
                        require(self.sessions.get(s['id']) is s, 401, 'session ended')
                        require(s['seq'] == seq, 409, 'superseded request')
                        supplied = data.get('token', '')
                        require(hmac.compare_digest(s['device'], supplied) or
                                (self.clock() < s.get('previous_until', 0) and
                                 hmac.compare_digest(s.get('previous', ''), supplied)), 401, 'session ended')
                        c = s['command']
                        if c and c['state'] == 'queued':
                            c['state'] = 'delivered'
                            c['delivered'] = self.clock()
                            return self.wire(s, seq, c, remaining)
                        left = min(deadline - time.monotonic(), s['expires'] - self.clock())
                        if not wait or left <= 0:
                            return self.wire(s, seq, remaining=remaining)
                        if not admitted:
                            if s['id'] in self.waiting or len(self.waiting) >= LONGPOLL_SLOTS:
                                return self.wire(s, seq, remaining=remaining)
                            self.waiting.add(s['id'])
                            admitted = True
                            if metadata is not None:
                                metadata['X-PenAssist-Poll'] = 'wait'
                        # Condition.wait releases the RLock, including recursive
                        # acquisition; every wake rechecks revocation/seq/TTL.
                        self.changed.wait(left)
                finally:
                    if admitted:
                        self.waiting.discard(s['id'])
            if action == 'result':
                c = s['command']
                require(c is not None and c['state'] == 'delivered' and data.get('command') == c['id'], 409, 'unexpected result')
                require(self.clock() - c['delivered'] <= COMMAND_TIMEOUT + 8, 409, 'late result')
                out = data.get('output', '')
                require(isinstance(out, str) and len(out) <= MAX_OUTPUT * 2 and re.fullmatch('(?:[0-9a-f]{2})*', out) is not None)
                status = data.get('status', '')
                require(isinstance(status, str) and re.fullmatch('[0-9]{1,3}', status) is not None and int(status) <= 255)
                s['result'] = dict(command=c['id'], output_hex=out, status=int(status), truncated=data.get('truncated') == '1')
                c['state'] = 'finished'
                return self.wire(s, seq)
            raise Reject(404, 'not found')

    def developer(self, action, data, bearer, ip):
        with self.lock:
            self.gc()
            self.authenticate(bearer, ip)
            self.allow(('operator-requests',), 600, 60)
            if action == 'pair':
                # Account-wide bound: changing IP cannot increase guessing budget.
                self.allow(('pair-account',), 5, 60)
                self.allow(('pair-session-window',), 120, TTL)
                code = data.get('code', '')
                require(isinstance(code, str) and re.fullmatch('[0-9]{6}', code), 404, 'code unavailable')
                s = next((s for s in self.sessions.values() if hmac.compare_digest(s['code'], code) and not s['paired'] and self.clock() < s['pair_until'] and self.clock() - s['seen'] < LEASE), None)
                require(s is not None, 404, 'code unavailable')
                s['paired'] = True
                self.changed.notify_all()
                s['developer'] = token()
                return dict(session=s['id'], developer_token=s['developer'], remaining=int(s['expires'] - self.clock()), max_timeout=COMMAND_TIMEOUT)
            s = self.sessions.get(data.get('session', ''))
            require(s is not None and s['paired'] and hmac.compare_digest(s['developer'], str(data.get('developer_token', ''))), 401, 'session ended')
            if action == 'stop':
                del self.sessions[s['id']]
                self.changed.notify_all()
                return {'ok': True}
            if action == 'status':
                age = max(0, self.clock() - s['seen'])
                c = s['command']
                # Authenticated request freshness is separate from pairing and
                # from successful command execution. Expose no credentials.
                return dict(remaining=max(0, int(s['expires'] - self.clock())),
                            state='paired' if age < LEASE else 'offline',
                            heartbeat_age=round(age, 3), lease_seconds=LEASE,
                            command_state=c['state'] if c else 'idle', result=s['result'])
            if action == 'command':
                require(self.clock() - s['seen'] < LEASE, 409, 'device offline')
                script = data.get('script')
                require(isinstance(script, str) and 0 < len(script.encode()) <= MAX_COMMAND and '\0' not in script)
                c = s['command']
                require(c is None or c['state'] == 'finished', 409, 'command pending')
                # Client request id prevents accidental submission retry replay.
                rid = data.get('request_id', '')
                require(isinstance(rid, str) and re.fullmatch('[A-Za-z0-9_-]{16,64}', rid), 400)
                used = s.setdefault('used', set())
                require(rid not in used, 409, 'replayed command')
                require(len(used) < 4096, 429, 'session command limit')
                used.add(rid)
                cid = token()
                s['command'] = dict(id=cid, hex=script.encode().hex(), state='queued', created=self.clock())
                s['result'] = None
                self.changed.notify_all()
                return dict(command=cid, timeout=COMMAND_TIMEOUT)
            raise Reject(404, 'not found')


class Handler(BaseHTTPRequestHandler):
    server_version = 'PenAssist/1.1'
    timeout = 5

    def log_message(self, *args):
        pass

    def do_POST(self):
        wire = self.path.startswith('/assist/v1/device/')
        metadata = {}
        try:
            require(self.client_address[0] in ('127.0.0.1', '::1'), 403, 'local proxy required')
            # Reverse proxy MUST overwrite this header, and MUST expose only HTTPS.
            require(self.headers.get('X-Forwarded-Proto') == 'https', 403, 'HTTPS required')
            require('?' not in self.path and '#' not in self.path, 404, 'not found')
            require(self.path.startswith('/assist/v1/'), 404, 'not found')
            lengths = self.headers.get_all('Content-Length', [])
            require(len(lengths) == 1 and 'Transfer-Encoding' not in self.headers)
            require(re.fullmatch('[0-9]{1,6}', lengths[0]) is not None)
            length = int(lengths[0])
            require(length <= MAX_BODY, 413, 'body too large')
            raw = self.rfile.read(length)
            require(len(raw) == length)
            ip = self.headers.get('X-Real-IP', '')
            try:
                ip = str(ipaddress.ip_address(ip))
            except ValueError:
                ip = self.client_address[0]
            if wire:
                require(self.headers.get('Content-Type') == 'application/x-www-form-urlencoded')
                fields = parse_qs(raw.decode('ascii'), keep_blank_values=True, strict_parsing=True, max_num_fields=12)
                require(all(len(v) == 1 for v in fields.values()))
                data = {k: v[0] for k, v in fields.items()}
                content = self.server.broker.device(self.path[len('/assist/v1/device/'):], data, ip, metadata).encode()
            else:
                require(self.path.startswith('/assist/v1/developer/'), 404, 'not found')
                require(self.headers.get('Content-Type') == 'application/json')
                def unique(pairs):
                    obj = {}
                    for k, v in pairs:
                        require(k not in obj)
                        obj[k] = v
                    return obj
                data = json.loads(raw, object_pairs_hook=unique)
                require(isinstance(data, dict))
                bearer = self.headers.get('Authorization', '')
                require(bearer.startswith('Bearer '), 401, 'unauthorized')
                result = self.server.broker.developer(self.path[len('/assist/v1/developer/'):], data, bearer[7:], ip)
                content = json.dumps(result, separators=(',', ':'), allow_nan=False).encode()
            status = 200
        except Reject as exc:
            status = exc.status
            content = (('ERROR\n' if wire else json.dumps({'error': exc.message}))).encode()
        except (ValueError, UnicodeError, TypeError, RecursionError):
            status, content = 400, b'ERROR\n' if wire else b'{"error":"invalid request"}'
        self.send_response(status)
        self.send_header('Content-Type', 'text/plain' if wire else 'application/json')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        for name, value in metadata.items():
            self.send_header(name, value)
        self.send_header('Connection', 'close')
        try:
            self.end_headers()
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError, ssl.SSLEOFError):
            pass
        self.close_connection = True


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # Behind proxy connection cap; internal thread count is additionally bounded.
    def __init__(self, address, broker):
        self.broker = broker
        self.slots = threading.BoundedSemaphore(32)
        super().__init__(address, Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--port', type=int, default=3101)
    args = p.parse_args()
    secret = os.environ.get('ASSIST_OPERATOR_TOKEN', '')
    import assist_management
    assist_management.install(Broker,Reject)
    service = Server(('127.0.0.1', args.port), Broker(secret))
    service.serve_forever(poll_interval=1)


if __name__ == '__main__':
    main()

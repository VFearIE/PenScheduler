"""Opt-in LAN SSH/relay broker only; never starts a listener or executes commands.

Attach Adapter to the existing HTTP handler (see internal-debug.md). Disabled by
 default. Device implementation is intentionally a separate, unshipped component.
"""
import base64
import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import secrets
import stat
import struct
import threading
import time
from urllib.parse import urlsplit

DEVICES = {'4c:11:54:84:6f:6f': 'Almond_V0',
           '60:7d:09:96:00:13': 'RK3562_Y02_V0',
           'f8:ed:ae:39:42:33': 'RK3562_Y03_V0'}
MAX_DURATION = 1800
POLL_SECONDS = 2
OFFLINE_SECONDS = 30
RETRY_SECONDS = 16
APPROVAL_SECONDS = 30
ADMIN_PREFIX = '/admin/api/internal-debug/'
DEVICE_PREFIX = '/api/internal-debug/v1/'
DENIED = '该功能仅面向开发者开放'


class Error(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message
        super().__init__(message)


def need(ok, code=400, message='invalid request'):
    if not ok:
        raise Error(code, message)


def digest(value):
    return hashlib.sha256(value.encode('ascii')).hexdigest()


def request_fingerprint(action, data):
    """Canonical JSON equality for retry matching; no raw request is retained."""
    try:
        raw = json.dumps([action, data], sort_keys=True, ensure_ascii=True,
                         separators=(',', ':'), allow_nan=False)
    except (ValueError, TypeError, RecursionError):
        raise Error(400, 'invalid request') from None
    return hashlib.sha256(raw.encode('ascii')).hexdigest()


def credential(value):
    need(isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_-]{43,128}', value),
         401, 'invalid credential')
    return digest(value)


def public_key(value):
    """Parse one bare Ed25519 public key. Never accepts options/comments/lines."""
    need(isinstance(value, str) and len(value) <= 128)
    fields = value.split(' ')
    need(len(fields) == 2 and fields[0] == 'ssh-ed25519')
    try:
        raw = base64.b64decode(fields[1], validate=True)
    except (ValueError, TypeError):
        raise Error(400, 'invalid public key') from None
    need(raw[:4] == struct.pack('>I', 11) and raw[4:15] == b'ssh-ed25519'
         and raw[15:19] == struct.pack('>I', 32) and len(raw) == 51)
    return 'ssh-ed25519 ' + base64.b64encode(raw).decode('ascii')


def load_digests(path):
    """Offline provisioning input: root-owned 0600 JSON, protected parent chain.

    Format {exact_mac: sha256_hex_of_random_device_token}. No raw tokens accepted.
    Refuses symlinks in any path component, hardlinks and non-root-writable dirs.
    """
    need(isinstance(path, str) and path.startswith('/'), 503, 'invalid provisioning file')
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        parts = path.split('/')[1:]
        need(all(p and p not in ('.', '..') for p in parts), 503)
        for part in parts[:-1]:
            nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            os.close(fd)
            fd = nxt
            info = os.fstat(fd)
            need(info.st_uid == 0 and not info.st_mode & 0o022, 503, 'unsafe provisioning directory')
        filefd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
        with os.fdopen(filefd, 'rb') as stream:
            info = os.fstat(stream.fileno())
            need(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and
                 stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1 and
                 info.st_size <= 1024, 503, 'unsafe provisioning file')
            data = strict_json(stream.read(1025))
    finally:
        os.close(fd)
    need(data and set(data) <= set(DEVICES), 503, 'invalid device registry')
    need(all(isinstance(v, str) and re.fullmatch('[a-f0-9]{64}', v)
             for v in data.values()) and len(set(data.values())) == len(data),
         503, 'invalid device digests')
    return data


def strict_json(raw):
    def unique(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError
            result[key] = value
        return result
    try:
        value = json.loads(raw, object_pairs_hook=unique,
                           parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        need(isinstance(value, dict))
        return value
    except (ValueError, TypeError, RecursionError, UnicodeError):
        raise Error(400, 'invalid JSON') from None


class Broker:
    def __init__(self, digests=None, *, enabled=False, clock=time.monotonic,
                 developer_public_key=None, login_ca_public=None,
                 certificate_issuer=None, relay_issuer=None):
        self.enabled, self.clock = enabled, clock
        self.digests = dict(digests or {})
        need(set(self.digests) <= set(DEVICES), 503)
        need(all(isinstance(v, str) and re.fullmatch('[a-f0-9]{64}', v)
                 for v in self.digests.values()), 503)
        need(len(set(self.digests.values())) == len(self.digests), 503)
        self.developer_public_key = (public_key(developer_public_key)
                                     if developer_public_key is not None else None)
        self.login_ca_public = (public_key(login_ca_public)
                                if login_ca_public is not None else None)
        need(certificate_issuer is None or callable(certificate_issuer), 503)
        need(certificate_issuer is None or self.login_ca_public is not None, 503)
        self.certificate_issuer = certificate_issuer
        need(relay_issuer is None or callable(relay_issuer), 503)
        need(relay_issuer is None or self.developer_public_key is not None, 503)
        self.relay_issuer = relay_issuer
        self.sessions = {}
        self.lock = threading.RLock()

    def sweep(self):
        now = self.clock()
        for sid, row in list(self.sessions.items()):
            cached = row.get('last_reply')
            if cached is not None and now - cached['at'] > RETRY_SECONDS:
                row['last_reply'] = None
            if row['state'] == 'approved' and now >= row['approval_until']:
                row.update(state='ended', reason='approval-expired', ended=now)
            elif row['state'] in ('starting', 'active') and not row.get('manual_session'):
                reason = 'expired' if now >= row['expires'] else (
                    'offline' if now - row['seen'] >= OFFLINE_SECONDS and not (
                        row['state'] == 'active' and row.get('offline_independent')) else '')
                if reason:
                    row.update(state='stopping', reason=reason)
            if row['state'] == 'ended' and now - row['ended'] >= 1800:
                del self.sessions[sid]

    def view(self, row):
        active = row['state'] == 'active'
        return dict(session=row['id'], mac=row['mac'], board=row['board'],
                    state=row['state'], reason=row['reason'],
                    transport=row.get('transport', 'ssh'),
                    remaining=(0 if row.get('manual_session') else max(0, math.ceil(row['expires'] - self.clock()))),
                    manual_session=bool(row.get('manual_session')),
                    heartbeat_age=round(max(0, self.clock() - row['seen']), 3),
                    endpoint=row.get('endpoint') if active else None,
                    host_key=row.get('host_key') if active else None,
                    teardown_confirmed=row['state'] == 'ended' and row['reason'] == 'device-stopped')

    def admin(self, action, data):
        """Called only after require_admin and same-origin POST validation."""
        with self.lock:
            need(self.enabled, 404, 'internal debug disabled')
            self.sweep()
            if action == 'list':
                return {'sessions': [self.view(s) for s in self.sessions.values()]}
            if action == 'approve':
                mac, board = data.get('mac'), data.get('board')
                need(isinstance(mac, str) and DEVICES.get(mac) == board and
                     mac in self.digests, 403, 'device not provisioned')
                duration = data.get('duration', 300)
                need(type(duration) is int and 1 <= duration <= MAX_DURATION)
                key = public_key(data.get('public_key'))
                need(not any(s['mac'] == mac and s['state'] != 'ended'
                             for s in self.sessions.values()), 409, 'session already exists')
                need(len(self.sessions) < 64, 429, 'session capacity reached')
                now, sid = self.clock(), secrets.token_urlsafe(32)
                row = dict(id=sid, mac=mac, board=board, public_key=key,
                           state='approved', reason='', expires=now + duration,
                           approval_until=min(now + duration, now + APPROVAL_SECONDS),
                           seen=now, seq=0, bearer=None, last_reply=None,
                           offline_independent=(self.login_ca_public is not None or
                                                self.relay_issuer is not None),
                           manual_session=(self.login_ca_public is not None or
                                           self.relay_issuer is not None),
                           transport='ssh', login_ca_public=self.login_ca_public)
                self.sessions[sid] = row
                result = self.view(row)
                if row['login_ca_public'] is not None:
                    result['login_ca_public'] = row['login_ca_public']
                return result
            sid = data.get('session', '')
            need(isinstance(sid, str), 400, 'invalid session')
            row = self.sessions.get(sid)
            need(row is not None, 404, 'session missing')
            if action == 'certificate':
                relay = row.get('transport', 'ssh') == 'relay'
                issuer = self.relay_issuer if relay else self.certificate_issuer
                need(issuer is not None and (relay or
                     row.get('login_ca_public') is not None), 503, 'certificate unavailable')
                need(row['state'] == 'active' and (row.get('manual_session') or
                     self.clock() < row['expires']), 403, DENIED)
                requested = data.get('public_key')
                need(isinstance(requested, str) and requested.isascii() and
                     hmac.compare_digest(requested, row['public_key']), 403, DENIED)
                need(not relay or hmac.compare_digest(requested, self.developer_public_key),
                     403, DENIED)
                ttl = 60 if row.get('manual_session') else min(
                    60, math.floor(row['expires'] - self.clock()))
                need(ttl > 0, 403, DENIED)
                principal = 'psdebug-' + row['id']
                # The callback runs under the session lock: stop and signing are serial.
                try:
                    certificate = issuer(
                        public_key=row['public_key'], principal=principal,
                        identifier=principal, ttl=ttl)
                except Exception:
                    raise Error(503, 'certificate unavailable') from None
                if relay:
                    need(isinstance(certificate, dict) and
                         set(certificate) == {'certificate', 'ca_certificate'} and
                         all(isinstance(value, str) and len(value) <= 32768 and
                             value.startswith('-----BEGIN CERTIFICATE-----\n') and
                             value.rstrip().endswith('-----END CERTIFICATE-----') and
                             'PRIVATE' not in value for value in certificate.values()),
                         503, 'certificate unavailable')
                    return dict(certificate, session=sid, expires_in=ttl, transport='relay')
                need(isinstance(certificate, str) and
                     certificate.startswith('ssh-ed25519-cert-v01@openssh.com ') and
                     len(certificate) <= 8192 and '\n' not in certificate and
                     '\r' not in certificate, 503, 'certificate unavailable')
                return dict(certificate=certificate, session=sid, expires_in=ttl)
            if action == 'status':
                return self.view(row)
            if action == 'stop':
                if row['state'] == 'approved':
                    row.update(state='ended', reason='cancelled-before-start', ended=self.clock())
                elif row['state'] != 'ended':
                    row.update(state='stopping', reason='admin-stop')
                return self.view(row)
            raise Error(404, 'unknown action')

    def authenticate_device(self, data):
        """Independent possession proof, never a poll bearer or reported identity."""
        mac, board = data.get('mac'), data.get('board')
        need(isinstance(mac, str) and DEVICES.get(mac) == board and
             mac in self.digests, 403, DENIED)
        supplied = credential(data.get('device_token'))
        need(hmac.compare_digest(supplied, self.digests[mac]), 401, DENIED)
        return mac, board

    def device(self, action, data):
        """request -> claim -> ready/poll/stopped; login is independent per SSH auth.

        request accepts only the server-configured developer public key. login uses
        the static device possession token, requires an active live session and
        exact approved public_key, and never updates heartbeat/seq/lease/bearer.
        """
        with self.lock:
            need(self.enabled, 404, 'internal debug disabled')
            self.sweep()
            if action == 'reconcile':
                # Teardown recovery is independent of lost rotating bearers.
                # Authenticate possession before looking up the supplied session.
                self.authenticate_device(data)
            if action == 'request':
                mac, board = self.authenticate_device(data)
                need(self.developer_public_key is not None, 403, DENIED)
                # This only creates a short approval; claim must still succeed
                # before the device may bind. Never use a device-supplied key.
                need('public_key' not in data, 400, 'public key is server configured')
                return self.admin('approve', dict(
                    mac=mac, board=board, public_key=self.developer_public_key,
                    duration=data.get('duration', 300)))
            sid = data.get('session')
            need(isinstance(sid, str), 401, 'invalid session')
            row = self.sessions.get(sid)
            if row is None and action == 'reconcile':
                # A server restart retires every in-memory session. Possession
                # and local teardown are still required; never create/revive it.
                need(bool(re.fullmatch(r'[A-Za-z0-9_-]{43,128}', sid)), 401, 'invalid session')
                need(data.get('listener_closed') is True and data.get('children_reaped') is True,
                     409, 'teardown not confirmed')
                return {'session':sid, 'state':'ended', 'teardown_confirmed':True, 'retired':True}
            need(row is not None, 401, 'invalid session')
            need(data.get('mac') == row['mac'] and data.get('board') == row['board'],
                 401, 'device identity mismatch')
            now = self.clock()
            if action == 'reconcile':
                need(row['state'] in ('stopping', 'ended') or
                     (row.get('manual_session') and row['state'] in ('active','starting','approved')),
                     409, 'session not stopping')
                need(data.get('listener_closed') is True and data.get('children_reaped') is True,
                     409, 'teardown not confirmed')
                if row['state'] != 'ended':
                    row['ended'] = now
                # Preserve an existing ended timestamp: retries cannot extend
                # retention, heartbeat or lease. Only teardown status advances.
                row.update(state='ended', reason='device-stopped', bearer=None)
                # A cached stopped acknowledgement remains usable, but never
                # expose an old ready/poll bearer after independent teardown.
                cached = row.get('last_reply')
                if cached is not None and cached['response'].get('state') != 'ended':
                    row['last_reply'] = None
                return {'session': sid, 'state': 'ended', 'teardown_confirmed': True}
            if action == 'login':
                self.authenticate_device(data)
                need(row['state'] == 'active' and (row.get('manual_session') or
                     now < row['expires']) and (row.get('offline_independent') or
                     now - row['seen'] < OFFLINE_SECONDS), 403, DENIED)
                requested = data.get('public_key')
                # Canonical text is deliberately compared exactly. Do not accept
                # authorized_keys options, comments, alternate encodings or lines.
                need(isinstance(requested, str) and requested.isascii() and
                     hmac.compare_digest(requested, row['public_key']), 403, DENIED)
                return {'allowed': True, 'public_key': row['public_key']}
            if action == 'claim':
                supplied = credential(data.get('device_token'))
                need(hmac.compare_digest(supplied, self.digests[row['mac']]), 401, 'invalid credential')
                need(row['state'] == 'approved' and now < row['approval_until'] and
                     (row.get('manual_session') or now < row['expires']),
                     409, 'approval unavailable')
                row.update(state='starting', seen=now)
            else:
                supplied = credential(data.get('token'))
                fingerprint = request_fingerprint(action, data)
                cached = row.get('last_reply')
                if (cached is not None and now - cached['at'] <= RETRY_SECONDS and
                        hmac.compare_digest(supplied, cached['bearer']) and
                        hmac.compare_digest(fingerprint, cached['request'])):
                    # sweep already ran. A stop decision always supersedes a
                    # lost continue response, without rotating or renewing it.
                    if row['state'] in ('stopping', 'ended') and not cached['response']['stop']:
                        cached['response'] = dict(cached['response'], stop=True,
                            remaining=max(0, math.floor(row['expires'] - now)))
                    return cached['response'].copy()
                need(row['bearer'] is not None and hmac.compare_digest(supplied, row['bearer']),
                     401, 'invalid credential')
                need(row['state'] in ('starting', 'active', 'stopping'), 409, 'session ended')
                seq = data.get('seq')
                need(type(seq) is int and seq == row['seq'] + 1, 409, 'sequence mismatch')
                need(action in ('ready', 'poll', 'stopped'), 404, 'unknown action')
                if action == 'stopped':
                    need(data.get('listener_closed') is True and data.get('children_reaped') is True,
                         409, 'teardown not confirmed')
                    row.update(state='ended', reason='device-stopped', ended=now,
                               bearer=None, seq=seq)
                    response = {'session': sid, 'seq': seq, 'stop': True, 'state': 'ended'}
                    row['last_reply'] = dict(at=now, bearer=supplied, request=fingerprint,
                                             response=response.copy())
                    return response
                if action == 'ready' and row['state'] != 'stopping':
                    need(row['state'] == 'starting', 409, 'already ready')
                    ip = data.get('lan_ip')
                    need(isinstance(ip, str))
                    try:
                        address = ipaddress.IPv4Address(ip)
                    except ipaddress.AddressValueError:
                        raise Error(400, 'invalid LAN address') from None
                    need(address in ipaddress.ip_network('192.168.0.0/16'))
                    port = data.get('port')
                    need(type(port) is int and 1024 <= port <= 65535)
                    transport = data.get('transport', 'ssh')
                    need(isinstance(transport, str) and transport in ('ssh', 'relay'),
                         400, 'invalid transport')
                    need(transport != 'relay' or self.relay_issuer is not None,
                         503, 'relay unavailable')
                    host_key = public_key(data.get('host_key'))
                    row.update(state='active', endpoint={'host': ip, 'port': port, 'user': 'root'},
                               host_key=host_key, transport=transport)
                row['seq'] = seq
                row['seen'] = now
            bearer = secrets.token_urlsafe(32)
            row['bearer'] = digest(bearer)
            stop = row['state'] == 'stopping'
            response = dict(session=sid, seq=row['seq'], token=bearer, stop=stop,
                            remaining=max(0, math.floor(row['expires'] - now)),
                            poll_seconds=POLL_SECONDS, network_loss_seconds=35)
            if row.get('manual_session'):
                response['manual_session'] = True
                response['remaining'] = MAX_DURATION  # compatibility; no server deadline
            if action == 'claim':
                response['public_key'] = row['public_key']
                if row.get('login_ca_public') is not None:
                    response['login_ca_public'] = row['login_ca_public']
            else:
                row['last_reply'] = dict(at=now, bearer=supplied, request=fingerprint,
                                         response=response.copy())
            return response


class Adapter:
    """route(handler) -> (status, JSON dict) or None. No socket ownership.

    Mount inside the legacy handler's routing try/except. Existing admin/origin
    exceptions propagate to its normal error encoder.
    Uses existing require_admin(); never substitutes assistance authentication.
    """
    def __init__(self, broker):
        self.broker = broker

    def route(self, handler):
        path = urlsplit(handler.path).path
        admin = path.startswith(ADMIN_PREFIX)
        if not admin and not path.startswith(DEVICE_PREFIX):
            return None
        try:
            need(handler.command == 'POST', 405, 'POST required')
            if admin:
                handler.require_admin()
                # Existing origin checker also rejects foreign Sec-Fetch-Site.
                handler.state.shell.check_origin(handler)
            lengths = handler.headers.get_all('Content-Length', [])
            need(len(lengths) == 1 and re.fullmatch('[0-9]{1,5}', lengths[0]) and
                 handler.headers.get('Transfer-Encoding') is None)
            size = int(lengths[0])
            need(0 < size <= 4096, 413, 'body too large')
            need(handler.headers.get('Content-Type', '').split(';')[0] == 'application/json',
                 415, 'JSON required')
            raw = handler.rfile.read(size)
            need(len(raw) == size)
            data = strict_json(raw)
            action = path[len(ADMIN_PREFIX if admin else DEVICE_PREFIX):]
            fn = self.broker.admin if admin else self.broker.device
            return 200, fn(action, data)
        except Error as exc:
            message = DENIED if not admin and exc.code in (401, 403) else exc.message
            return exc.code, {'error': message}

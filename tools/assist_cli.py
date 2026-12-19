#!/usr/bin/env python3
"""Developer console; separate operator authentication and one-time device pairing.
No secret arguments, history file, automatic command retries or output persistence.
"""
import argparse
import getpass
import json
import os
import re
import secrets
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


class API:
    def __init__(self, url, operator_token, ca=None):
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/'):
            raise ValueError('Use an HTTPS service origin')
        self.url = url.rstrip('/')
        self.secret = operator_token
        context = ssl.create_default_context(cafile=ca)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args):
                raise ValueError('Redirect refused')
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=context))
        self.session = {}

    def call(self, action, **data):
        request = urllib.request.Request(self.url + '/assist/v1/developer/' + action,
            json.dumps(dict(self.session, **data), separators=(',', ':')).encode(),
            {'Authorization': 'Bearer ' + self.secret, 'Content-Type': 'application/json'}, method='POST')
        try:
            with self.opener.open(request, timeout=10) as response:
                raw = response.read(80000)
                if response.read(1):
                    raise ValueError('Oversized server response')
                return json.loads(raw)
        except urllib.error.HTTPError as err:
            raise RuntimeError('Request rejected (HTTP %d); session may have ended' % err.code) from None
        except (urllib.error.URLError, OSError):
            raise RuntimeError('Connection failed; command is never resubmitted automatically') from None

    def pair(self, code):
        if not re.fullmatch('[0-9]{6}', code):
            raise ValueError('Six digits required')
        result = self.call('pair', code=code)
        self.session = {k: result[k] for k in ('session', 'developer_token')}
        return result

    def execute(self, script):
        submitted = self.call('command', script=script, request_id=secrets.token_urlsafe(18))
        cid = submitted['command']
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            status = self.call('status')
            result = status.get('result')
            if result and result.get('command') == cid:
                return result
            time.sleep(0.5)
        raise RuntimeError('Result not confirmed; command must not be retried blindly')


def main():
    parser = argparse.ArgumentParser(description='PenScheduler developer assistance (root commands, no PTY)')
    parser.add_argument('--url', required=True)
    parser.add_argument('--ca', help='Trusted PEM CA bundle; default is system trust')
    parser.add_argument('--script', help='UTF-8 script file (<=4096 bytes), then exit')
    args = parser.parse_args()
    secret = os.environ.get('ASSIST_OPERATOR_TOKEN') or getpass.getpass('Developer operator token: ')
    if len(secret) < 43:
        raise ValueError('A separate random developer token is required')
    api = API(args.url, secret, args.ca)
    # Hidden input avoids copying a short-lived code into shell history/logs.
    api.pair(getpass.getpass('Six-digit device pairing code: '))
    print('Connected. Independent /bin/sh commands; no PTY, stdin, persistent cwd or job control. Limit: 8 seconds / 32 KiB output.')
    print(':status checks session; :stop revokes it; :quit leaves the device session active until device cancel/expiry.')
    def show(script):
        result = api.execute(script)
        # Render output as text, stripping terminal controls which could alter the operator terminal.
        text = bytes.fromhex(result['output_hex']).decode('utf-8', errors='replace')
        text = ''.join(ch if ch in '\n\t' or (ord(ch) >= 32 and ord(ch) != 127) else '\\x%02x' % ord(ch) for ch in text)
        print(text, end='' if text.endswith('\n') else '\n')
        print('[exit %s%s]' % (result['status'], ', output truncated' if result['truncated'] else ''))
    if args.script:
        with open(args.script, encoding='utf-8') as f:
            script = f.read(4097)
        show(script)
        return
    while True:
        try:
            line = input('root> ')
        except (EOFError, KeyboardInterrupt):
            print('\nOperator disconnected; device session remains bounded by its expiry.')
            return
        if not line.strip():
            continue
        if line == ':quit':
            return
        if line == ':stop':
            api.call('stop')
            print('Session revoked.')
            return
        if line == ':status':
            result = api.call('status')
            print('%s; %s seconds remaining' % (result['state'], result['remaining']))
            continue
        try:
            show(line)
        except (RuntimeError, ValueError) as exc:
            print(str(exc), file=sys.stderr)


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, ValueError, KeyError) as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(1)

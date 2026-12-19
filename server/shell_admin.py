"""Isolated SSH management extension. Standard library; never logs commands or output."""
import collections
import base64
import hashlib
import hmac
import http.cookies
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import threading
import time
import urllib.parse
import urllib.request

MAX_OUTPUT = 65536
TIMEOUT = 28
COOKIE = '__Host-penlog_shell'
SHORTCUTS = {
    'screenshot': ('截图', 'miniapp_cli capture /tmp/penlog-screen.png >/dev/null 2>&1; [ -f /tmp/penlog-screen.png ] && echo SCREENSHOT_READY', False),
    'reboot': ('重启', '/sbin/reboot', True),
    'poweroff': ('关机', '/sbin/poweroff', True),
    'uptime': ('亮屏时间', 'cat /tmp/.screen_state 2>/dev/null; cat /proc/uptime; uptime', False),
    'ps': ('进程', 'ps', False),
    'ls': ('文件', 'ls -lA', False),
    'awake': ('保持唤醒', 'hal-screen on; hal-screen keep', True),
    'screenoff': ('息屏', 'hal-screen off', True),
    'test': ('连接测试', 'id; hostname; get_pcba_version', False),
}


class Error(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message


class Shell:
    def __init__(self, env, base='/opt/penlog', admin_check=None):
        self.env = dict(env)
        self.base = Path(base)
        self.admin_check = admin_check or (lambda _: False)
        self.origin = env.get('PENLOG_SHELL_ORIGIN', 'https://log.676767767.xyz').rstrip('/')
        parsed = urllib.parse.urlsplit(self.origin)
        self.origin_valid = parsed.scheme == 'https' and bool(parsed.hostname) and parsed.path == '' and not parsed.username and not parsed.query and not parsed.fragment
        self.hostname = parsed.hostname
        self.sitekey = env.get('PENLOG_TURNSTILE_SITE_KEY', '')
        self.ts_secret = env.get('PENLOG_TURNSTILE_SECRET_KEY', '')
        self.lock = threading.RLock()
        self.sessions = {}
        self.hits = collections.OrderedDict()
        self.active = threading.BoundedSemaphore(2)
        self.jobs = {}
        self.verify = self.verify_turnstile

    @property
    def configured(self):
        # Cloudflare test keys must never enable a production shell.
        return bool(self.origin_valid and self.sitekey and self.ts_secret and not self.sitekey.startswith(('1x', '2x', '3x')) and not self.ts_secret.startswith(('1x', '2x', '3x')))

    def rate(self, key, maximum=20, window=60):
        now = time.monotonic()
        with self.lock:
            for old in list(self.hits):
                if not self.hits[old] or self.hits[old][-1] <= now - window:
                    del self.hits[old]
            hits = [t for t in self.hits.get(key, ()) if t > now - window]
            if len(hits) >= maximum or (key not in self.hits and len(self.hits) >= 4096):
                raise Error(429, '请求过于频繁，请稍后再试')
            self.hits[key] = hits + [now]

    def audit(self, event, **fields):
        # Deliberately exclude command, output, cookies, tokens and full IP.
        row = {'at': int(time.time()), 'event': event, **fields}
        path = self.base / 'data/shell-audit.jsonl'
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.lock:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            with os.fdopen(fd, 'a') as stream:
                stream.write(json.dumps(row, ensure_ascii=False) + '\n')

    def admin(self, handler):
        bearer = handler.headers.get('Authorization', '')
        token = bearer[7:] if bearer.startswith('Bearer ') else ''
        if not token:
            try:
                jar=http.cookies.SimpleCookie();jar.load(handler.headers.get('Cookie',''));token=jar['__Host-penlog_admin'].value
            except (KeyError,http.cookies.CookieError):token=''
        if not self.admin_check(token):
            raise Error(401, '管理员登录已过期')
        return token

    def require_config(self):
        if not self.configured:
            raise Error(503, 'SSH 未启用：需要有效的 Turnstile 站点密钥和服务端密钥')

    def check_origin(self, handler):
        if handler.headers.get('Origin') != self.origin:
            raise Error(403, '来源校验失败')
        if handler.headers.get('Sec-Fetch-Site', 'same-origin') not in ('same-origin', 'none'):
            raise Error(403, '来源校验失败')

    def verify_turnstile(self, token, action="penlog-shell"):
        data = urllib.parse.urlencode({'secret': self.ts_secret, 'response': token}).encode()
        request = urllib.request.Request('https://challenges.cloudflare.com/turnstile/v0/siteverify', data=data, method='POST')
        try:
            with urllib.request.urlopen(request, timeout=6) as response:
                result = json.loads(response.read(16384))
            return result.get('success') is True and result.get('hostname') == self.hostname and result.get('action') == action
        except (OSError, ValueError, TypeError):
            return False

    def body(self, handler):
        length = handler.headers.get_all('Content-Length', [])
        if len(length) != 1 or not re.fullmatch(r'[0-9]{1,6}', length[0]) or handler.headers.get('Transfer-Encoding'):
            raise Error(400, '请求长度无效')
        size = int(length[0])
        if size > 8192:
            raise Error(413, '请求过大')
        if handler.headers.get('Content-Type', '').split(';')[0] != 'application/json':
            raise Error(415, '需要 JSON 请求')
        handler.connection.settimeout(8)
        try:
            raw = handler.rfile.read(size)
            obj = json.loads(raw)
            if len(raw) != size or not isinstance(obj, dict):
                raise ValueError
            return obj
        except (ValueError, OSError, RecursionError):
            raise Error(400, '请求内容无效') from None

    def session(self, handler, *, csrf=False):
        token = self.admin(handler)
        self.require_config()
        cookie = http.cookies.SimpleCookie()
        try:
            cookie.load(handler.headers.get('Cookie', ''))
            sid = cookie[COOKIE].value
        except (KeyError, http.cookies.CookieError):
            raise Error(401, '请先通过 SSH 安全验证') from None
        now = time.monotonic()
        with self.lock:
            row = self.sessions.get(sid)
            if not row or row['until'] <= now or not hmac.compare_digest(row['admin'], hashlib.sha256(token.encode()).hexdigest()):
                self.sessions.pop(sid, None)
                raise Error(401, 'SSH 会话已过期，请重新验证')
            if csrf:
                self.check_origin(handler)
                if not hmac.compare_digest(handler.headers.get('X-CSRF-Token', ''), row['csrf']):
                    raise Error(403, 'CSRF 校验失败')
            return sid, row

    def relay(self, action, payload):
        path = Path(self.env.get('PENLOG_ASSIST_OPERATOR_FILE', '/etc/penassist/operator.env'))
        if not path.is_file() or path.stat().st_mode & 0o077:
            raise Error(503, '协助中继凭据不可用')
        values = {}
        for line in path.read_text().splitlines():
            if '=' in line and not line.startswith('#'):
                key, value = line.split('=', 1)
                values[key.strip()] = value.strip().strip('"').strip("'")
        token = values.get('ASSIST_OPERATOR_TOKEN', '')
        if len(token) < 43:
            raise Error(503, '协助中继凭据不可用')
        request = urllib.request.Request('http://127.0.0.1:3101/assist/v1/developer/management-' + action,
                   json.dumps(payload).encode(), headers={'Content-Type': 'application/json',
                   'Authorization': 'Bearer ' + token, 'X-Forwarded-Proto': 'https', 'X-Real-IP': '127.0.0.1'}, method='POST')
        try:
            with urllib.request.urlopen(request, timeout=4) as response:
                raw = response.read(70000)
                if len(raw) >= 70000:
                    raise ValueError
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise ValueError
                return result
        except urllib.error.HTTPError as error:
            raise Error(error.code if error.code in (401, 409, 429) else 502, '协助会话不可用，请在词典笔开启开发者协助并配对') from None
        except (OSError, ValueError):
            raise Error(502, '协助中继暂不可用') from None

    def devices(self):
        result = self.relay('list', {})
        rows = result.get('devices', [])
        if not isinstance(rows, list) or len(rows) > 64:
            raise Error(502, '设备状态无效')
        return {'devices': rows, 'source': 'PenAssist 出站加密协助会话', 'updated_at': int(time.time())}

    def dispatch(self, handler, path):
        headers = {}
        if handler.command == 'GET' and path == '/admin/api/ssh/config':
            self.admin(handler)
            return 200, {'enabled': self.configured, 'site_key': self.sitekey if self.configured else '',
                         'message': '' if self.configured else 'SSH 尚未启用，请配置 PENLOG_TURNSTILE_SITE_KEY 和 PENLOG_TURNSTILE_SECRET_KEY'}, headers
        if handler.command == 'POST' and path == '/admin/api/ssh/login':
            admin = self.admin(handler)
            self.check_origin(handler)
            self.rate(('login-global',), 40, 300)
            self.rate(('login', handler.client_address[0], handler.headers.get('X-Forwarded-For', '')[:96]), 5, 300)
            self.require_config()
            body = self.body(handler)
            password = body.get('password')
            expected = self.env.get('PENLOG_SSH_PASSWORD', '')
            if not isinstance(password, str) or not expected or not hmac.compare_digest(hashlib.sha256(password.encode()).digest(), hashlib.sha256(expected.encode()).digest()):
                raise Error(403, '远程协助密码错误')
            proof = body.get('turnstile_token')
            if not isinstance(proof, str) or not 1 <= len(proof) <= 2048:
                raise Error(400, '请完成人机验证')
            if not self.verify(proof):
                self.audit('login_denied')
                raise Error(403, 'Turnstile 验证失败，请重试')
            sid, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            fingerprint = hashlib.sha256(admin.encode()).hexdigest()
            with self.lock:
                now = time.monotonic()
                self.sessions = {k: v for k, v in self.sessions.items() if v['until'] > now and v['admin'] != fingerprint}
                if len(self.sessions) >= 128:
                    raise Error(503, 'SSH 会话容量已满')
                self.sessions[sid] = {'admin': fingerprint, 'csrf': csrf, 'until': now + 600, 'audit': secrets.token_hex(6)}
            try:
                self.audit('login', session=self.sessions[sid]['audit'])
            except OSError:
                with self.lock:
                    self.sessions.pop(sid, None)
                raise Error(503, '审计不可用') from None
            headers['Set-Cookie'] = COOKIE + '=' + sid + '; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Strict'
            return 200, {'ok': True, 'csrf': csrf, 'expires_in': 600, 'shortcuts': [{'id': k, 'label': v[0], 'confirm': v[2], 'command':v[1]} for k, v in SHORTCUTS.items()]}, headers
        sid, session = self.session(handler, csrf=handler.command == 'POST')
        self.rate(('session', sid), 180, 60)
        if handler.command == 'GET' and path == '/admin/api/ssh/devices':
            self.rate(('status', sid), 12, 60)
            return 200, self.devices(), headers
        if handler.command == 'POST' and path == '/admin/api/ssh/logout':
            with self.lock:
                self.sessions.pop(sid, None)
            headers['Set-Cookie'] = COOKIE + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict'
            return 200, {'ok': True}, headers
        if handler.command=='POST' and path=='/admin/api/ssh/rename':
            body=self.body(handler);device=body.get('device');name=body.get('name')
            if not isinstance(device,str) or not re.fullmatch(r'[A-Za-z0-9_-]{32,64}',device):raise Error(400,'设备无效')
            if not isinstance(name,str) or not 1<=len(name.strip())<=40 or any(ord(c)<32 or ord(c)==127 for c in name):raise Error(400,'设备名称须为 1–40 个字符')
            return 200,self.relay('rename',{'session':device,'name':name.strip()}),headers
        if handler.command=='POST' and path=='/admin/api/ssh/stop':
            body=self.body(handler)
            if body.get('confirmed') is not True:raise Error(400,'请确认结束协助')
            device=body.get('device')
            if not isinstance(device,str) or not re.fullmatch(r'[A-Za-z0-9_-]{32,64}',device):raise Error(400,'设备无效')
            result=self.relay('stop',{'session':device});self.audit('device_stop',session=session['audit'],device=device)
            return 200,result,headers
        if handler.command == 'POST' and path == '/admin/api/ssh/pair':
            body = self.body(handler)
            self.rate(('pair', sid), 5, 60)
            return 200, self.relay('pair', {'code': body.get('code'), 'name': body.get('name')}), headers
        if handler.command == 'POST' and path == '/admin/api/ssh/result':
            body = self.body(handler)
            jobid = body.get('job')
            with self.lock:
                job = self.jobs.get(jobid) if isinstance(jobid, str) else None
            if not job or job['sid'] != sid or time.monotonic() - job['at'] > 120:
                raise Error(404, '命令记录已过期')
            if job.get('image_stage')=='done':
                return 200,{'pending':False,'output':job['image_data'],'screenshot':True,'exit_code':0,'truncated':False,'timed_out':False},headers
            result = self.relay('status', {'session': job['device']})
            outcome = result.get('result')
            if not outcome or outcome.get('command') != job['command']:
                return 200, {'pending': True}, headers
            try:
                raw = bytes.fromhex(outcome['output_hex'])
                if len(raw) > MAX_OUTPUT:
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                raise Error(502, '命令输出无效') from None
            text = raw.decode('utf-8', 'replace')
            if job['action']=='screenshot' and outcome['status']==0:
                if job['image_stage']=='capture':
                    job['image_stage']='transfer'
                else:
                    chunk=''.join(text.split())
                    if not re.fullmatch(r'(?:[0-9a-f]{2})*',chunk):raise Error(502,'截图数据无效')
                    job['image_hex']+=chunk
                    if len(job['image_hex'])>1048576:raise Error(502,'截图超过 512 KiB')
                    if len(chunk)<16384:
                        image=bytes.fromhex(job['image_hex'])
                        if not image.startswith(b'\x89PNG\r\n\x1a\n'):raise Error(502,'截图格式无效')
                        job['image_stage']='done'
                        text='data:image/png;base64,'+base64.b64encode(image).decode()
                        job['image_data']=text
                if job['image_stage']!='done':
                    offset=len(job['image_hex'])//2
                    script='dd if=/tmp/penlog-screen.png bs=1 skip='+str(offset)+' count=8192 2>/dev/null | od -An -v -tx1'
                    sent=self.relay('command',{'session':job['device'],'script':script,'request_id':secrets.token_urlsafe(18)})
                    job['command']=sent['command']
                    return 200,{'pending':True},headers
            if not job.get('audited'):
                self.audit('exec_done', session=session['audit'], operation=jobid, device=job['device'], exit_code=outcome['status'], output_bytes=len(raw), truncated=outcome.get('truncated') is True)
                job['audited'] = True
            return 200, {'pending': False, 'output': text, 'screenshot': job['action'] == 'screenshot', 'exit_code': outcome['status'], 'truncated': outcome.get('truncated') is True, 'timed_out': outcome['status'] == 124}, headers
        if handler.command != 'POST' or path != '/admin/api/ssh/exec':
            raise Error(404, 'not found')
        body = self.body(handler)
        device = body.get('device')
        action = body.get('shortcut', 'free')
        if not isinstance(device, str) or not re.fullmatch(r'[A-Za-z0-9_-]{32,64}', device) or not isinstance(action, str):
            raise Error(400, '设备或操作无效')
        if action == 'free':
            command = body.get('command')
            if not isinstance(command, str) or not 1 <= len(command.encode()) <= 4000 or '\x00' in command:
                raise Error(400, '命令必须为 1–4096 字节')
        elif action in SHORTCUTS:
            command = SHORTCUTS[action][1]
            if SHORTCUTS[action][2] and body.get('confirmed') is not True:
                raise Error(400, '请确认设备操作')
        else:
            raise Error(400, '未知快捷操作')
        self.rate(('exec', sid), 12, 60)
        if not self.active.acquire(blocking=False):
            raise Error(429, '已有命令运行，请稍后重试')
        operation = secrets.token_hex(8)
        try:
            self.audit('exec_start', session=session['audit'], operation=operation, device=device, action=action, command_bytes=len(command.encode()))
            # Existing device agent enforces root, 8s timeout and 32KiB output.
            selected = next((row for row in self.devices()['devices'] if row['id'] == device), None)
            if not selected or not selected['paired'] or not selected['online']:
                raise Error(409, '请在词典笔开启开发者协助并配对')
            script = '[ "$(id -u)" = 0 ] || exit 91\n' + command
            result = self.relay('command', {'session': device, 'script': script, 'request_id': secrets.token_urlsafe(18)})
            with self.lock:
                now = time.monotonic()
                self.jobs = {k: v for k, v in self.jobs.items() if now - v['at'] < 120}
                if len(self.jobs) >= 128:
                    raise Error(503, '命令记录容量已满')
                self.jobs[operation] = {'sid': sid, 'device': device, 'command': result['command'], 'at': now, 'action': action,'image_hex':'','image_offset':0,'image_stage':'capture'}
            return 200, {'job': operation, 'timeout': result.get('timeout', 8)}, headers
        except Error as error:
            self.audit('exec_failed', session=session['audit'], operation=operation, device=device, status=error.code)
            raise
        finally:
            self.active.release()

    def handle(self, handler):
        path = urllib.parse.urlsplit(handler.path).path
        if not path.startswith('/admin/api/ssh/'):
            return False
        try:
            code, obj, headers = self.dispatch(handler, path)
        except Error as error:
            code, obj, headers = error.code, {'error': error.message}, {}
        except (OSError, ValueError, TypeError, KeyError):
            code, obj, headers = 503, {'error': 'SSH 服务暂不可用'}, {}
        data = json.dumps(obj, ensure_ascii=False).encode()
        handler.send_response(code)
        for key, value in {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': str(len(data)),
                           'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                           'Referrer-Policy': 'no-referrer', **headers}.items():
            handler.send_header(key, value)
        handler.end_headers()
        handler.wfile.write(data)
        handler.close_connection = True
        return True


def install(handler, env, admin_check, base='/opt/penlog', admin_login=None):
    shell = Shell(env, base, admin_check)
    def admin_entry(self):
        path = urllib.parse.urlsplit(self.path).path
        if self.command == 'GET' and path == '/admin/api/security/config':
            obj = {'enabled': shell.configured, 'site_key': shell.sitekey if shell.configured else '',
                   'message': '' if shell.configured else '管理入口已锁定：请配置 PENLOG_TURNSTILE_SITE_KEY 和 PENLOG_TURNSTILE_SECRET_KEY'}
            self._security_send(200, obj)
            return True
        if self.command == 'POST' and path == '/admin/api/login':
            try:
                shell.check_origin(self)
                shell.rate(('admin-login-global',), 40, 300)
                shell.rate(('admin-login', self.client_address[0], self.headers.get('X-Forwarded-For', '')[:96]), 5, 300)
                shell.require_config()
                data = shell.body(self)
                proof, password = data.get('turnstile_token'), data.get('password')
                if not isinstance(proof, str) or not 1 <= len(proof) <= 2048 or not isinstance(password, str) or len(password.encode()) > 1024:
                    raise Error(400, '请输入管理密码并完成人机验证')
                if not shell.verify(proof, 'penlog-admin'):
                    raise Error(403, 'Turnstile 验证失败')
                token = admin_login(password) if admin_login else None
                if not token:
                    raise Error(403, '管理密码错误或 PENLOG_ADMIN_PASSWORD 未配置')
                shell.audit('admin_login')
                self._security_send(200, {'ok': True, 'token': token})
            except Error as error:
                self._security_send(error.code, {'error': error.message})
            except (OSError, ValueError, TypeError):
                self._security_send(503, {'error': '管理验证服务不可用'})
            return True
        if self.command == 'POST' and path == '/admin/api/logout':
            # Every token is revoked through the caller's existing session store.
            try:
                token = shell.admin(self)
                shell.check_origin(self)
                admin_login(None, token)
                with shell.lock:
                    fingerprint = hashlib.sha256(token.encode()).hexdigest()
                    shell.sessions = {k: v for k, v in shell.sessions.items() if v['admin'] != fingerprint}
                self._security_send(200, {'ok': True})
            except Error as error:
                self._security_send(error.code, {'error': error.message})
            return True
        return False
    def security_send(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        for key, value in {'Content-Type': 'application/json; charset=utf-8', 'Content-Length': str(len(data)),
                           'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                           'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY'}.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True
    handler._security_send = security_send
    for name in ('do_GET', 'do_POST'):
        original = getattr(handler, name)
        def routed(self, original=original):
            if not admin_entry(self) and not shell.handle(self):
                return original(self)
        setattr(handler, name, routed)
    return shell

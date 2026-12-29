"""PenLog 兼容候选。单进程，配置仅在启动时加载。"""
import base64
import binascii
import hashlib
import hmac
import http.cookies
import ipaddress
import json
import os
import re
import secrets
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse,parse_qs

import shell_admin
import internal_debug

BASE = Path('/opt/penlog')
MAX_BODY = 64 * 1024  # 管理请求，上传使用独立硬上限
MAX_UPLOAD_BODY = 8 * 1024 * 1024
MAX_EVIDENCE_STRING = 6 * 1024 * 1024
MAX_ARTIFACT_BYTES = 4 * 1024 * 1024
DAY = 86400
ADMIN_COOKIE='__Host-penlog_admin'
ADMIN_TTL=168*3600

def request_token(headers):
    bearer=headers.get('Authorization','')
    if bearer.startswith('Bearer ') and bearer[7:].strip():return bearer[7:].strip()
    try:
        jar=http.cookies.SimpleCookie();jar.load(headers.get('Cookie',''))
        return jar[ADMIN_COOKIE].value if ADMIN_COOKIE in jar else ''
    except http.cookies.CookieError:return ''
ZONE = timezone(timedelta(hours=8))
MODELS = {
    'RK3562_Y02_V0': 'X7 Pro', 'RK3562_Y03_V0': 'X7',
    'RK3562_Y07_V0': 'X7P 长续航', 'RK3562_Melon_V0': 'X6P',
    'RK3562_Olive_V0': 'P6', 'RK3562_Orange_V0': '答疑笔 space X',
    'RK3326_Y05_V0': '听力宝 Y05', 'Cherry-3566_V0': 'X3S', 'RK3566_Cherry_V0': 'X3S (Cherry)',
    'Almond_V0': 'P5', 'RK3562_Melon_pro_V0': 'X6 Pro (Melon Pro)',
}


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False).encode()


def read(path):
    obj = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(obj, dict):
        raise ValueError
    encode(obj)  # 确认历史记录可用 UTF-8 返回
    return obj


def save(path, obj, *, replace=False):
    # 发布完整文件。日志禁止覆盖，公告以最后一次替换为准。
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(encode(obj))
            f.flush()
            os.fsync(f.fileno())
            if replace:
                os.replace(tmp, path)
            else:
                os.link(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def validate_evidence(data):
    """Validate only the optional v1 envelope; never rewrite evidence or legacy data."""
    if 'evidence' not in data:
        return
    evidence = data['evidence']
    def bad():
        raise Rejected(400, 'bad evidence')
    if (not isinstance(evidence, dict)
            or type(evidence.get('schema_version')) is not int
            or evidence['schema_version'] != 1 or evidence.get('read_only') is not True):
        bad()
    sections = evidence.get('sections', {})
    if not isinstance(sections, (dict, list)) or len(sections) > 128:
        bad()
    for section in sections.values() if isinstance(sections, dict) else sections:
        if not isinstance(section, dict):
            bad()
        if 'status' in section and (not isinstance(section['status'], str) or len(section['status']) > 128):
            bad()
        if 'items' in section and (not isinstance(section['items'], (dict, list)) or len(section['items']) > 4096):
            bad()
    if 'summary' in evidence and not isinstance(evidence['summary'], dict):
        bad()
    # Iterative walk bounds unknown extensions too, without depending on section names.
    pending = [(evidence, 0)]
    nodes = 0
    while pending:
        value, depth = pending.pop()
        nodes += 1
        if nodes > 100000 or depth > 24:
            bad()
        if isinstance(value, dict):
            if len(value) > 512 or any(len(key) > 256 for key in value):
                bad()
            pending.extend((child, depth + 1) for child in value.values())
            for key in ('base64', 'raw_base64', 'data_base64', 'content_base64', 'bytes_base64'):
                if key not in value:
                    continue
                encoded = value[key]
                if not isinstance(encoded, str) or len(encoded) > MAX_EVIDENCE_STRING:
                    bad()
                try:
                    original = base64.b64decode(encoded, validate=True)
                except (ValueError, binascii.Error):
                    bad()
                if len(original) > MAX_ARTIFACT_BYTES:
                    bad()
        elif isinstance(value, list):
            if len(value) > 8192:
                bad()
            pending.extend((child, depth + 1) for child in value)
        elif isinstance(value, str):
            if len(value.encode('utf-8')) > MAX_EVIDENCE_STRING:
                bad()
        elif value is not None and not isinstance(value, (int, float, bool)):
            bad()


def evidence_summary(data):
    """Small scalar metadata only: never scan sections/artifacts to populate a list."""
    evidence = data.get('evidence')
    evidence = evidence if isinstance(evidence, dict) else {}
    summary = evidence.get('summary')
    summary = summary if isinstance(summary, dict) else {}
    def count(*keys):
        for key in keys:
            value = summary.get(key)
            if type(value) is int and 0 <= value <= 2**53 - 1:
                return value
        return None
    schema = evidence.get('schema_version')
    return dict(evidence_schema=schema if type(schema) is int and 0 <= schema <= 65535 else None,
                evidence_bytes=count('bytes', 'total_bytes', 'raw_bytes'),
                evidence_complete=summary.get('complete') if type(summary.get('complete')) is bool else None,
                evidence_sections=count('sections_total', 'section_count', 'sections_count'),
                evidence_sections_ok=count('sections_ok', 'completed_sections'),
                evidence_timeouts=count('timeouts', 'timeout_count'),
                evidence_truncated=count('truncated', 'truncated_count'))


def index_scalar(value):
    # Old logs are not schema constrained; prevent arbitrary containers entering cache.
    if value is None or type(value) in (int, float, bool):
        return value
    return value if isinstance(value, str) and len(value) <= 256 else None


class Store:
    def __init__(self, base):
        self.logs = base / 'data/logs'
        self.ann = base / 'data/announcement.json'
        self.page = base / 'static/admin.html'
        self.index_lock=threading.RLock();self.index_cache={};self.index_rows=[];self.index_signature=None

    def announcement(self, text=None):
        if text is not None:
            obj = {'text': text, 'updated_at': datetime.now(ZONE).strftime('%Y-%m-%d %H:%M')}
            save(self.ann, obj, replace=True)
            return obj
        try:
            return read(self.ann)
        except (OSError, ValueError, RecursionError):
            return {'text': '', 'updated_at': ''}

    def append(self, data):
        now = datetime.now(ZONE)
        folder = self.logs / now.strftime('%Y-%m-%d')
        start = secrets.randbelow(900)
        for offset in range(900):
            lid = now.strftime('%Y%m%d%H%M') + str(100 + (start + offset) % 900)
            path = folder / (lid + '.json')
            if path.exists():
                continue
            try:
                save(path, {'id': lid, 'received_at': now.strftime('%Y-%m-%d %H:%M:%S'), 'data': data})
                return lid
            except FileExistsError:
                continue
        raise OSError('log minute full')

    def detail(self, lid):
        if re.fullmatch('[0-9]{15}', lid):
            folder = f'{lid[:4]}-{lid[4:6]}-{lid[6:8]}'
            try:
                return read(self.logs / folder / (lid + '.json'))
            except (FileNotFoundError, ValueError, RecursionError):
                pass
        return None

    def index(self):
        def mapping(v):return v if isinstance(v,dict) else {}
        with self.index_lock:
            paths=sorted(self.logs.glob('????-??-??/*.json'),reverse=True)
            signature=[]
            for path in paths:
                try:st=path.stat();signature.append((str(path),st.st_mtime_ns,st.st_size))
                except OSError:continue
            if signature==self.index_signature:return iter(self.index_rows.copy())
            current={};rows=[]
            for filename,modified,size in signature:
                cached=self.index_cache.get(filename)
                if cached and cached[:2]==(modified,size):row=cached[2]
                else:
                    try:
                        obj=read(Path(filename));data=mapping(obj.get('data'));hw=mapping(data.get('hardware'));fps=mapping(data.get('fps'));probe=mapping(fps.get('probe'));board=hw.get('board') if isinstance(hw.get('board'),str) else ''
                        row=dict(id=index_scalar(obj.get('id')),day=Path(filename).parent.name,received_at=index_scalar(obj.get('received_at')),model=MODELS.get(board,board or '未知机型'),board=board,vrefresh=index_scalar(hw.get('vrefresh')),app_version=index_scalar(mapping(data.get('app')).get('version')),user_fps=index_scalar(fps.get('user_set_fps') or fps.get('recorded_fps') or 0),probe_ratio=index_scalar(probe.get('ratio')),probe_effective=index_scalar(probe.get('effective')),user_note=data.get('user_note') if isinstance(data.get('user_note'),str) else '')
                        row.update(evidence_summary(data))
                    except (OSError,ValueError,RecursionError):continue
                current[filename]=(modified,size,row);rows.append(row)
            self.index_signature=signature;self.index_cache=current;self.index_rows=rows
            return iter(rows.copy())

    def groups(self):
        groups={}
        for row in self.index():
            board=row['board']
            if board not in groups:groups[board]={'board':board,'model':row['model'],'count':0,'latest':row.get('received_at'),'latest_id':row['id']}
            groups[board]['count']+=1
        return list(groups.values())

    def log_page(self,board,before='',limit=25):
        rows=[r for r in self.index() if r['board']==board]
        page=[r for r in rows if not before or str(r['id'])<before][:limit+1]
        more=len(page)>limit;page=page[:limit]
        return {'logs':page,'total':len(rows),'has_more':more,'next':str(page[-1]['id']) if more else ''}


class State:
    def __init__(self, env, base=BASE):
        if not env.get('PENLOG_SECRET') or not env.get('PENLOG_ADMIN_PASSWORD'):
            raise SystemExit('需设置 PENLOG_SECRET 和 PENLOG_ADMIN_PASSWORD')
        self.secret = env['PENLOG_SECRET'].encode()
        self.admin = hashlib.sha256(env['PENLOG_ADMIN_PASSWORD'].encode()).digest()
        self.proxy = env.get('PENLOG_TRUST_PROXY') == '1'
        self.store = Store(base)
        self.lock = threading.Lock()
        self.sessions = {}
        self.session_file=base/'data/admin-sessions.json'
        try:
            persisted=read(self.session_file)
            if persisted.get('credential')==self.admin.hex():self.sessions={k:float(v) for k,v in persisted.get('sessions',{}).items() if re.fullmatch('[a-f0-9]{64}',k) and isinstance(v,(int,float)) and time.time()<v<=time.time()+ADMIN_TTL}
        except (OSError,ValueError,TypeError):pass
        self.hits = {}
        self.next_gc = 0
        self.shell = shell_admin.Shell(env, str(base), self.authorized)
        registry=env.get('PENLOG_INTERNAL_DEBUG_REGISTRY')
        if registry:
            public=Path(env['PENLOG_INTERNAL_DEBUG_OWNER_PUBLIC']).read_text().strip().split()
            owner=' '.join(public[:2])
            ca_public=env.get('PENLOG_INTERNAL_DEBUG_CA_PUBLIC')
            ca_private=env.get('PENLOG_INTERNAL_DEBUG_CA_PRIVATE')
            internal_debug.need(bool(ca_public) == bool(ca_private), 503, 'both CA paths required')
            issuer=None
            tls_paths=[env.get('PENLOG_INTERNAL_DEBUG_' + name) for name in
                       ('TLS_CA_PRIVATE','TLS_CA_CERT','TLS_OWNER_CSR')]
            internal_debug.need(not any(tls_paths) or all(tls_paths), 503,
                                'all TLS CA and owner CSR paths required')
            relay_issuer=None
            try:
                if ca_public:
                    import internal_cert
                    issuer=internal_cert.Issuer(ca_public,ca_private)
                if all(tls_paths):
                    import internal_tls_cert
                    relay_issuer=internal_tls_cert.Issuer(*tls_paths,owner_public_key=owner)
                broker=internal_debug.Broker(internal_debug.load_digests(registry),enabled=True,
                    developer_public_key=owner,login_ca_public=issuer.public_key if issuer else None,
                    certificate_issuer=issuer,relay_issuer=relay_issuer)
            except BaseException:
                if issuer:issuer.close()
                if relay_issuer:relay_issuer.close()
                raise
        else:
            broker=internal_debug.Broker()
        self.internal_debug=internal_debug.Adapter(broker)
        if registry:
            import internal_control
            self.internal_control=internal_control.start(broker,str(Path(registry).parent/'control.sock'))


    def allow(self, route, ip):
        window = 3600 if route == '/api/upload' else 300
        with self.lock:
            now = time.monotonic()
            if now >= self.next_gc:
                self.hits = {k: v for k, v in self.hits.items() if v[-1] > now}
                self.sessions = {k: v for k, v in self.sessions.items() if v > time.time()}
                self.next_gc = now + 60
            key = (route, ip)
            active = [exp for exp in self.hits.get(key, ()) if exp > now]
            if len(active) >= 10:
                return False
            self.hits[key] = active + [now + window]
            return True

    def login(self, password):
        if not hmac.compare_digest(hashlib.sha256(password.encode()).digest(), self.admin):
            return None
        token = secrets.token_urlsafe(24)
        with self.lock:
            self.sessions={k:v for k,v in self.sessions.items() if v>time.time()}
            if len(self.sessions)>=128:self.sessions.pop(min(self.sessions,key=self.sessions.get))
            self.sessions[hashlib.sha256(token.encode()).hexdigest()] = time.time()+ADMIN_TTL
            self.persist_sessions()
        return token

    def persist_sessions(self):
        save(self.session_file,{'credential':self.admin.hex(),'sessions':self.sessions},replace=True)
        self.session_file.chmod(0o600)

    def authorized(self, token, revoke=False):
        key=hashlib.sha256(token.encode()).hexdigest()
        with self.lock:
            until=self.sessions.get(key,0)
            if revoke or (until and until<=time.time()):
                self.sessions.pop(key,None);self.persist_sessions()
            return until>time.time()


class Rejected(Exception):
    pass


class Handler(BaseHTTPRequestHandler):
    server_version = 'PenLog/1.0'
    timeout = 20

    def log_message(self, *args):
        pass  # 不记录 URL、头部或正文

    def handle_api(self):
        self.state = self.server.state
        self.store = self.state.store
        self.route = urlparse(self.path).path
        self.response_headers={}
        if self.command=='POST' and self.route.startswith('/admin/'):
            try:self.state.shell.check_origin(self)
            except shell_admin.Error as err:self._reject_origin=err
            else:self._reject_origin=None
        else:self._reject_origin=None
        if self._reject_origin:
            self.send_error(403,'Origin rejected');return
        if self.state.shell.handle(self):
            return
        try:
            adapter=getattr(self.state,'internal_debug',None)
            internal=adapter.route(self) if adapter else None
            if internal is not None:code,response=internal
            else:
                response = self.get() if self.command == 'GET' else self.post()
                code = 200
        except Rejected as err:
            code, message = err.args
            response = {'error': message}
            if self.route == '/api/upload':
                response['ok'] = False
        except shell_admin.Error as err:
            code,response=err.code,{'error':err.message}
        except OSError:
            code, response = 503, {'ok': False, 'error': 'service unavailable'}
        html = isinstance(response, bytes)
        content = response if html else encode(response)
        self.send_response(code)
        content_type='text/html' if html else 'application/json'
        if self.route in ('/admin/ssh-ui.js', '/admin/evidence-ui.js'):content_type='text/javascript'
        if self.route=='/admin/ssh-ui.css':content_type='text/css'
        self.send_header('Content-Type', content_type + '; charset=utf-8')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        if not self.route.startswith('/admin'):
            self.send_header('Access-Control-Allow-Origin', '*')
        if html:
            self.send_header('X-Frame-Options', 'DENY')
        for key,value in self.response_headers.items():self.send_header(key,value)
        self.end_headers()
        self.wfile.write(content)

    do_GET = do_POST = handle_api

    def require_admin(self, revoke=False):
        token = request_token(self.headers)
        if not self.state.authorized(token, revoke):
            raise Rejected(401, 'unauthorized')

    def get(self):
        if self.route == '/api/announcement':
            return self.store.announcement()
        if self.route == '/health':
            return {'ok': True}
        if self.route == '/admin/api/security/config':
            return {'enabled':self.state.shell.configured,'site_key':self.state.shell.sitekey if self.state.shell.configured else '', 'message':'' if self.state.shell.configured else '正在配置安全验证'}
        if self.route in ('/admin/ssh-ui.js', '/admin/ssh-ui.css', '/admin/evidence-ui.js'):
            filename = self.route.rsplit('/', 1)[-1]
            return (self.store.page.parent / filename).read_bytes()
        if self.route == '/admin':
            try:
                return self.store.page.read_bytes()
            except FileNotFoundError:
                raise Rejected(404, 'admin page missing')
        if self.route=='/admin/api/session':
            self.require_admin()
            return {'ok':True,'expires_in':max(0,int(self.state.sessions[hashlib.sha256(request_token(self.headers).encode()).hexdigest()]-time.time()))}
        if self.route=='/admin/api/log-groups':
            self.require_admin();groups=self.store.groups()
            return {'groups':groups,'total':sum(r['count'] for r in groups)}
        if self.route == '/admin/api/logs':
            self.require_admin();query=parse_qs(urlparse(self.path).query,keep_blank_values=True)
            if 'board' not in query:return {'logs':list(self.store.index())}
            board=query['board'][0];before=query.get('before',[''])[0]
            if len(board)>256 or (before and not re.fullmatch('[0-9]{15}',before)):raise Rejected(400,'invalid cursor')
            try:limit=max(1,min(50,int(query.get('limit',['25'])[0])))
            except ValueError:raise Rejected(400,'invalid limit')
            return self.store.log_page(board,before,limit)
        if self.route.startswith('/admin/api/log/'):
            self.require_admin()
            obj = self.store.detail(self.route[len('/admin/api/log/'):])
            if obj is not None:
                return obj
        raise Rejected(404, 'not found')

    def body(self):
        lengths = self.headers.get_all('Content-Length', ['0'])
        if (len(lengths) != 1 or 'Transfer-Encoding' in self.headers
                or not re.fullmatch('[0-9]{1,16}', lengths[0].strip())):
            raise Rejected(400, 'bad length')
        size = int(lengths[0])
        limit = MAX_UPLOAD_BODY if self.route == '/api/upload' else MAX_BODY
        if size > limit:
            raise Rejected(413, 'body too large')
        raw = self.rfile.read(size)
        if len(raw) != size:
            raise Rejected(400, 'bad length')
        return raw

    def verify(self, raw):
        ts = self.headers.get('X-Timestamp', '')
        try:
            timestamp = int(ts)
        except ValueError:
            raise Rejected(400, 'bad timestamp')
        if not timestamp - 300 <= time.time() <= timestamp + 300:
            raise Rejected(400, 'timestamp expired')
        expected = hmac.new(self.state.secret, raw + ts.encode(), hashlib.sha256).hexdigest()
        sig = self.headers.get('X-Signature', '')
        if not sig.isascii() or not hmac.compare_digest(sig, expected):
            raise Rejected(403, 'bad signature')

    def client_ip(self):
        if self.state.proxy:
            try:
                return str(ipaddress.ip_address(self.headers.get('X-Forwarded-For', '').strip()))
            except ValueError:
                pass
        return self.client_address[0]

    def post(self):
        upload = self.route == '/api/upload'
        if upload or self.route == '/admin/api/login':
            if not self.state.allow(self.route, self.client_ip()):
                raise Rejected(429, 'too many requests')
        elif self.route == '/admin/api/logout':
            self.require_admin(revoke=True)
            self.response_headers['Set-Cookie']=ADMIN_COOKIE+'=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict'
            return {'ok': True}
        elif self.route == '/admin/api/announcement':
            self.require_admin()
        else:
            raise Rejected(404, 'not found')
        raw = self.body()
        if upload:
            self.verify(raw)
        try:
            obj = json.loads(raw.decode())
            if not isinstance(obj, dict):
                raise Rejected(400, 'bad structure' if upload else 'bad json')
            encode({'data': obj})
        except (ValueError, RecursionError):
            raise Rejected(400, 'bad json')
        if upload:
            if 'hardware' not in obj and 'app' not in obj:
                raise Rejected(400, 'missing fields')
            validate_evidence(obj)
            return {'ok': True, 'id': self.store.append(obj)}
        if self.route == '/admin/api/login':
            self.state.shell.check_origin(self)
            self.state.shell.require_config()
            proof=obj.get('turnstile_token','')
            if not isinstance(proof,str) or not self.state.shell.verify(proof,'penlog-admin'):
                raise Rejected(403,'人机验证失败')
            pwd = obj.get('password', '')
            if not isinstance(pwd, str):
                raise Rejected(400, 'bad json')
            token = self.state.login(pwd)
            if not token:
                raise Rejected(403, 'bad password')
            self.response_headers['Set-Cookie']=ADMIN_COOKIE+'='+token+'; Path=/; Max-Age='+str(ADMIN_TTL)+'; HttpOnly; Secure; SameSite=Strict'
            return {'ok': True, 'token': token,'expires_in':ADMIN_TTL}
        text = obj.get('text', '')
        if not isinstance(text, str):
            raise Rejected(400, 'bad json')
        return {'ok': True, 'announcement': self.store.announcement(text)}


if __name__ == '__main__':
    config = State(os.environ)
    with ThreadingHTTPServer(('127.0.0.1', 3100), Handler) as service:
        service.state = config
        service.serve_forever()

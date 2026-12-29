#!/usr/bin/env python3
"""Root Linux test. Uses AF_UNIX socketpair; creates no network listener."""
import json
import os
from pathlib import Path
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]

def run(*args):
    return subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

def main():
    if os.geteuid():
        raise SystemExit('requires root Linux fixture (no deployment)')
    with tempfile.TemporaryDirectory(prefix='relay117-', dir='/tmp') as t:
        d = Path(t)
        binary = d/'fixture'
        flags=['-DRELAY_TEST_FORCE_PTRACE'] if '--ptrace' in sys.argv else []
        run('cc', '-std=c11', '-Os', '-Wall', '-Wextra', '-Werror', *flags, '-o', str(binary),
            str(ROOT/'tests/internal-lan-relay117.c'), '-ldl')
        if flags:
            cap=subprocess.run([str(binary),'ptrace-capability'],capture_output=True,text=True,timeout=5)
            if cap.returncode==77:
                print(cap.stdout.strip());return
            assert cap.returncode==0,(cap.stdout,cap.stderr)
        def key(name, cn):
            run('openssl', 'req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
                '-nodes', '-keyout', str(d/(name+'.key')), '-out', str(d/(name+'.csr')), '-subj', '/CN='+cn)
        key('ca', 'fixture-ca')
        conf = d/'ca.ext'
        conf.write_text('basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n')
        run('openssl', 'x509', '-req', '-in', str(d/'ca.csr'), '-signkey', str(d/'ca.key'),
            '-out', str(d/'client-ca.pem'), '-days', '1', '-extfile', str(conf))
        def sign(name, cn, usage):
            key(name, cn)
            ext=d/(name+'.ext')
            ext.write_text('basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage='+usage+'\nsubjectAltName=IP:127.0.0.1\n')
            run('openssl', 'x509', '-req', '-in', str(d/(name+'.csr')), '-CA', str(d/'client-ca.pem'),
                '-CAkey', str(d/'ca.key'), '-CAcreateserial', '-days', '1', '-out', str(d/(name+'.crt')), '-extfile', str(ext))
        sign('server', 'fixture-server', 'serverAuth')
        sign('client', 'session117', 'clientAuth')
        sign('wrong', 'other-session', 'clientAuth')
        sign('serveronly', 'session117', 'serverAuth')
        # Offline CA fixture creates an already expired client cert.
        (d/'index').write_text(''); (d/'serial').write_text('1000\n')
        cfg=d/'ca.cnf'
        cfg.write_text(f'[ca]\ndefault_ca=local\n[local]\ndatabase={d}/index\nserial={d}/serial\nnew_certs_dir={d}\ncertificate={d}/client-ca.pem\nprivate_key={d}/ca.key\ndefault_md=sha256\npolicy=policy\n[policy]\ncommonName=supplied\n')
        run('openssl', 'ca', '-batch', '-config', str(cfg), '-in', str(d/'client.csr'),
            '-out', str(d/'expired.crt'), '-startdate', '200101000000Z', '-enddate', '200102000000Z', '-extfile', str(d/'client.ext'))
        (d/'principal').write_text('session117')
        for f in d.iterdir():
            f.chmod(0o600)
        binary.chmod(0o700)
        count=0
        def request(body, cert='client', raw=None, cancel=False):
            nonlocal count
            a,b=socket.socketpair()
            p=subprocess.Popen([str(binary),str(d),str(b.fileno())],pass_fds=(b.fileno(),),stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            b.close()
            ctx=ssl.create_default_context(cafile=str(d/'client-ca.pem'))
            if cert:
                ctx.load_cert_chain(str(d/(cert+'.crt')), str(d/(('client' if cert=='expired' else cert)+'.key')))
            data=b''
            try:
                a.settimeout(8)
                with ctx.wrap_socket(a,server_hostname='127.0.0.1') as s:
                    payload=json.dumps(body).encode()
                    wire=raw or b'POST /exec HTTP/1.1\r\nHost: fixture\r\nContent-Length: '+str(len(payload)).encode()+b'\r\n\r\n'+payload
                    s.sendall(wire)
                    if cancel:
                        limit=time.monotonic()+3
                        while (not (d/'pid').exists() or not (d/'pid').read_text().strip()) and time.monotonic()<limit:
                            time.sleep(.01)
                        assert (d/'pid').exists(), 'command failed to start'
                        p.send_signal(signal.SIGTERM)
                    while True:
                        z=s.recv(65536)
                        if not z: break
                        data+=z
            except (ssl.SSLError,ConnectionError):
                pass
            finally:
                a.close()
                try: p.communicate(timeout=8)
                except subprocess.TimeoutExpired:
                    p.kill();p.communicate();raise
            count+=1
            if not data:return None
            headers,content=data.split(b'\r\n\r\n',1)
            length=int(next(x.split(b':',1)[1] for x in headers.split(b'\r\n') if x.lower().startswith(b'content-length:')))
            assert length==len(content), 'response framing'
            return int(headers.split()[1]),json.loads(content)
        def result(cmd, timeout=3):
            status,r=request({'cmd':cmd,'timeout':timeout})
            assert status==200,(status,r)
            return r,bytes.fromhex(r['output_hex'])
        r,o=result('printf relay-ok; exit 7');assert r['exit']==7 and o==b'relay-ok'
        for cert in (None,'wrong','expired','serveronly'):
            assert request({'cmd':'echo UNAUTHORIZED'},cert=cert) is None,cert
        for body in ({'cmd':'true','timeout':31},{'cmd':'true','timeout':0},{'cmd':'true','extra':1},{}):
            assert request(body)[0]==400
        for raw in (b'POST /exec HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nContent-Length: 2\r\n\r\n{}',
                    b'POST /exec HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n',
                    b'POST /exec HTTP/1.1\r\nHost: x\r\nContent-Length: 65537\r\n\r\n'):
            assert request({},raw=raw)[0]==400
        r,o=result('sleep 10',1);assert r['exit']==124
        r,o=result('head -c 150000 /dev/zero');assert r['truncated'] and len(o)==131072
        r,o=result(str(binary)+' probe');assert r['exit']==0 and b'detach-denied' in o,(r,o)
        request({'cmd':'echo $$ > '+str(d/'pid')+'; sleep 20','timeout':30},cancel=True)
        pid=int((d/'pid').read_text())
        try:
            stat=Path(f'/proc/{pid}/stat').read_text()
            assert stat.split(') ',1)[1].startswith('Z'), 'cancel left running process'
        except FileNotFoundError:
            pass
        assert request({},raw=b'POST /end HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}')[0]==200
        # Real concurrent /end against an active /exec, still without bind/listen.
        pairs=[socket.socketpair(),socket.socketpair()]
        p=subprocess.Popen([str(binary),str(d),*[str(b.fileno()) for a,b in pairs]],
                           pass_fds=tuple(b.fileno() for a,b in pairs),stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        for a,b in pairs:b.close()
        ctx=ssl.create_default_context(cafile=str(d/'client-ca.pem'))
        ctx.load_cert_chain(str(d/'client.crt'),str(d/'client.key'))
        channels=[]
        try:
            for a,b in pairs:
                a.settimeout(5);channels.append(ctx.wrap_socket(a,server_hostname='127.0.0.1'))
            (d/'pid').unlink()
            payload=json.dumps({'cmd':'echo $$ > '+str(d/'pid')+'; sleep 20','timeout':30}).encode()
            channels[0].sendall(b'POST /exec HTTP/1.1\r\nHost: x\r\nContent-Length: '+str(len(payload)).encode()+b'\r\n\r\n'+payload)
            deadline=time.monotonic()+3
            while (not (d/'pid').exists() or not (d/'pid').read_text().strip()) and time.monotonic()<deadline:time.sleep(.01)
            assert (d/'pid').exists()
            start=time.monotonic()
            channels[1].sendall(b'POST /end HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}')
            reply=b''
            while True:
                try:z=channels[1].recv(4096)
                except ssl.SSLError:break
                if not z:break
                reply+=z
            assert b'200 OK' in reply and b'"ended":true' in reply,reply
            p.communicate(timeout=5)
            assert time.monotonic()-start<5
            pid=int((d/'pid').read_text())
            try:assert Path(f'/proc/{pid}/stat').read_text().split(') ',1)[1].startswith('Z')
            except FileNotFoundError:pass
        finally:
            for c in channels:c.close()
            for a,b in pairs:a.close()
            if p.poll() is None:p.kill();p.communicate()
        count+=2
        # Invalid paths exit before ever touching networking.
        link=d/'link';link.symlink_to(d,target_is_directory=True)
        for path in (link,d/'..',d/'missing'):
            rc=subprocess.run([str(binary),str(path),'999'],capture_output=True,timeout=3).returncode
            assert rc==3,(path,rc)
        (d/'principal').chmod(0o644)
        assert subprocess.run([str(binary),str(d),'999'],capture_output=True,timeout=3).returncode==3
        backend='ptrace-forced-EINVAL' if flags else 'seccomp'
        print(f'PASS {count} socketpair TLS/API requests; backend={backend}; exec/timeout/cancel/output/syscall-policy/private-path checks; no bind/listen')

if __name__=='__main__':main()

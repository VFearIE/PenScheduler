#!/usr/bin/env python3
"""Local loopback TLS comparison only; no device, account or production access."""
import json
import os
from pathlib import Path
import secrets
import ssl
import statistics
import struct
import subprocess
import sys
import tempfile
import threading
import time
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'server'))
from assist import Broker, Handler, Server

ROOT=Path(__file__).resolve().parents[1]
SAMPLES=8


def percentile(values,p):
    return sorted(values)[max(0,int(len(values)*p+.999)-1)]


def main():
    if os.geteuid()!=0:raise SystemExit('Disposable root sandbox required')
    with tempfile.TemporaryDirectory(prefix='assist-latency-') as temp:
        folder=Path(temp)
        baseline=folder/'baseline.c'
        baseline.write_bytes(subprocess.check_output(['git','show','4cf4019:tools/assist_device.c'],cwd=ROOT))
        bins={}
        for name,source in [('baseline',baseline),('improved',ROOT/'tools/assist_device.c')]:
            bins[name]=folder/name
            subprocess.run(['cc','-DASSIST_POWER_TRANSPORT_TEST','-std=c11','-O2','-Wall','-Wextra','-Werror','-I',str(ROOT/'tools'),'-o',str(bins[name]),str(source)],check=True,capture_output=True)
        bins['reuse']=folder/'reuse'
        bins['reuse'].write_bytes(bins['improved'].read_bytes());bins['reuse'].chmod(0o700)
        worker=folder/'worker'
        subprocess.run(['cc','-std=c11','-O2','-Wall','-Wextra','-Werror','-Wno-deprecated-declarations','-o',str(worker),str(ROOT/'tools/assist_transport.c'),'-ldl'],check=True,capture_output=True)
        transport=worker.read_bytes();bins['reuse'].write_bytes(bins['reuse'].read_bytes()+transport+b'PSATRN12'+struct.pack('<Q',len(transport)))
        cert,key=folder/'cert.pem',folder/'key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,capture_output=True)
        op=secrets.token_urlsafe(32)
        broker=Broker(op)
        counters={'tcp':0,'requests':0}
        class TLS(Handler):
            # Local model of the persistent public Caddy/CF frontend only.
            protocol_version='HTTP/1.1'
            def setup(self):super().setup();counters['tcp']+=1
            def send_header(self,key,value):
                if key.lower()!='connection':super().send_header(key,value)
            def do_POST(self):
                counters['requests']+=1
                self.headers['X-Forwarded-Proto']='https'
                self.headers['X-Real-IP']='127.0.0.1'
                super().do_POST();self.close_connection=False
        server=Server(('127.0.0.1',0),broker);server.RequestHandlerClass=TLS
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.minimum_version=ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(cert,key);server.socket=context.wrap_socket(server.socket,server_side=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        report={'scope':'local loopback verified TLS, broker API called in-process, transport-only power mock; not pen/public network','samples_per_variant':SAMPLES,'variants':{},'frontend':'local HTTP/1.1 keepalive adapter; production broker Connection: close unchanged','observation_interval_ms':20}
        try:
            for name,binary in bins.items():
                session=folder/(name+'-session');session.mkdir(mode=0o700)
                def cli(action,*args):
                    return subprocess.check_output([str(binary),action,str(session),*args],text=True).strip()
                counters['tcp']=counters['requests']=0
                broker=Broker(op);server.broker=broker
                begun=time.monotonic();assert cli('start','https://127.0.0.1:'+str(server.server_port),str(cert))=='STARTED'
                try:
                    until=time.monotonic()+15
                    while time.monotonic()<until:
                        status=cli('status')
                        if status.startswith('PSA1\nconnected\n'):break
                        time.sleep(.02)
                    else:raise RuntimeError('register timed out')
                    registration=time.monotonic()-begun
                    d=broker.developer('pair',{'code':status.splitlines()[2]},op,'127.0.0.1')
                    elapsed=[];queued=[];delivery_to_result=[]
                    initial_deadline=int((session/'state').read_text().splitlines()[5])
                    for _ in range(SAMPLES):
                        t=time.monotonic()
                        submitted=broker.developer('command',dict(d,script='id',request_id=secrets.token_urlsafe(18)),op,'127.0.0.1')
                        until=t+20
                        while time.monotonic()<until:
                            with broker.lock:result=broker.sessions[d['session']]['result']
                            if result and result['command']==submitted['command']:break
                            time.sleep(.02)
                        else:raise RuntimeError('result timed out')
                        assert result['status']==0 and bytes.fromhex(result['output_hex']).startswith(b'uid=')
                        finished=time.monotonic()
                        with broker.lock:c=dict(broker.sessions[d['session']]['command'])
                        elapsed.append((finished-t)*1000)
                        queued.append((c['delivered']-c['created'])*1000)
                        delivery_to_result.append((finished-c['delivered'])*1000)
                    report['variants'][name]={'success':SAMPLES,'registration_ms':round(registration*1000,1),'tcp_connections':counters['tcp'],'http_requests':counters['requests'],'conservative_deadline_drift_seconds':initial_deadline-int((session/'state').read_text().splitlines()[5])}
                    for key,values in [('command_ms',elapsed),('queue_ms',queued),('delivery_to_result_ms',delivery_to_result)]:
                        report['variants'][name][key]={'p50':round(statistics.median(values),1),'p95_nearest_rank':round(percentile(values,.95),1),'samples':[round(v,1) for v in values]}
                finally:
                    cli('cancel');until=time.monotonic()+12
                    while cli('status')!='ENDED' and time.monotonic()<until:time.sleep(.02)
            print(json.dumps(report,ensure_ascii=False,indent=2))
        finally:
            server.shutdown();server.server_close()

if __name__=='__main__':main()

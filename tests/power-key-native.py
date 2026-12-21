from pathlib import Path
import os,subprocess,tempfile,time,json,struct
R=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='pk-unit-',dir='/tmp') as tmp:
 p=Path(tmp);inputs=p/'input';inputs.mkdir();root=p/'state';root.mkdir(mode=0o700);binary=p/'check'
 subprocess.run(['gcc','-std=c11','-O1','-Wall','-Wextra','-Werror','-DPK_TEST','-DPK_TTL_MS=5000',f'-DPK_INPUT_DIR="{inputs}"',str(R/'native/power_key_check.c'),'-o',str(binary)],check=True)
 fds=[]
 for n,cap in [(5,'power'),(19,'power'),(88,'key')]:
  path=inputs/f'event{n}';os.mkfifo(path);(inputs/f'event{n}.caps').write_text(cap+'\n');fds.append(os.open(path,os.O_RDWR|os.O_NONBLOCK))
 owner=subprocess.Popen(['sleep','30']);birth=Path(f'/proc/{owner.pid}/stat').read_text().rsplit(')',1)[1].split()[19]
 def call(action,token):
  args=[str(binary),action,str(root),token]+([str(owner.pid),birth] if action=='start' else [])
  r=subprocess.run(args,capture_output=True,text=True,timeout=5);return json.loads(r.stdout)
 def event(i,code,value,typ=1):os.write(fds[i],struct.pack('@llHHi',0,0,typ,code,value))
 def wait(token,state):
  for _ in range(40):
   r=call('status',token)
   if r['state']==state:return r
   time.sleep(.025)
  raise AssertionError((state,r))
 a='a'*32;b='b'*32;c='c'*32
 try:
  assert call('start',a)['state']=='ready'
  event(0,102,1);event(0,102,0);event(0,116,0);event(0,116,2)
  time.sleep(.1);assert call('status',a)['state']=='waiting'
  event(0,116,1);event(1,116,0);time.sleep(.1);assert call('status',a)['state']=='waiting'
  event(0,116,0);wait(a,'passed');print('PASS power cycle, other keys/repeat/release ignored; multi-node down/up cannot cross-pair')
  assert call('start',b)['state']=='ready';assert call('status',a)['state']=='error';assert call('status',b)['state']=='waiting'
  event(0,116,1);event(0,3,0,0);event(0,0,0,0);event(0,116,0);time.sleep(.1);assert call('status',b)['state']=='waiting'
  assert call('cancel',b)['state']=='cancelled';event(0,116,1);event(0,116,0);time.sleep(.1);assert call('status',b)['state']=='cancelled'
  assert call('start',c)['state']=='ready';assert call('status',c)['state']=='waiting';print('PASS nonce isolation, SYN_DROPPED reset, cancellation, queued events drained')
  fields=(root/'state').read_text().split();fields[8]=str(int(fields[8])-6000);fields[9]=fields[8];(root/'state').write_text(' '.join(fields)+'\n')
  assert call('status',c)['state']=='timeout';print('PASS boot-time hard deadline prevents late approval')
  c='e'*32;assert call('start',c)['state']=='ready'
  owner.terminate();owner.wait();wait(c,'error');print('PASS owner death prevents passed status')
  (root/'state').unlink();os.symlink(p/'outside',root/'state');assert call('start','d'*32)['state']=='error';assert not (p/'outside').exists();print('PASS state symlink refused')
 finally:
  if owner.poll() is None:owner.terminate();owner.wait()
  for fd in fds:os.close(fd)

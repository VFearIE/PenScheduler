import pathlib as P,tempfile,socket,subprocess as S,os,time
src=P.Path('view/hold.sh').read_text().replace('__CLASS__','A')
with tempfile.TemporaryDirectory(dir='/tmp') as tmp,socket.socket(socket.AF_UNIX) as sock:
 d=P.Path(tmp);sock.bind(tmp+'/sock')
 def put(n,s):
  t=d/(n+'.tmp');t.write_text(str(s)+'\n');t.replace(d/n)
 def exe(n,s):put(n,s);(d/n).chmod(0o700)
 def wait(fn):
  end=time.monotonic()+5
  while time.monotonic()<end:
   if fn():return
   time.sleep(.02)
  raise AssertionError([f.name for f in d.iterdir()])
 def calls():return (d/'calls').read_text().splitlines() if (d/'calls').exists() else []
 worker=src.replace('__DIR__',tmp).replace('/proc/$pid/stat',tmp+'/stat').replace('/var/run/miniapp-dbg.socket',tmp+'/sock').replace('/tmp/.screen_state',tmp+'/screen').replace('/proc/uptime',tmp+'/uptime').replace('sleep 4','sleep .05').replace('sleep "$delay"','sleep .03')
 exe('boot.sh',worker);exe('pidof','#!/bin/sh\necho 111');exe('curl','#!/bin/sh\necho call >> calls\necho \'{"ret":0}\'')
 put('stat',' '.join(['111','(miniapp)','S']+['0']*18+['88','0']));put('target_fps','60');put('screen','screen_on=1');put('uptime','100.0 50.0')
 p=S.Popen(['/bin/sh','boot.sh','applied'],cwd=d,env={**os.environ,'PATH':tmp+':'+os.environ['PATH']})
 try:
  wait(lambda:(d/'hold.status').exists());assert not calls();put('screen','screen_on=0');wait(lambda:'sleep' in (d/'hold.events').read_text());assert not calls()
  put('uptime','250.0 50.0');put('screen','screen_on=1');wait(lambda:'wake' in (d/'hold.events').read_text());time.sleep(.25);assert not calls();assert (d/'target_fps').read_text().strip()=='60'
  put('uptime','300.0 50.0');wait(lambda:'resume-gap' in (d/'hold.events').read_text());time.sleep(.25);assert not calls()
  for cycle in range(3):
   put('screen','screen_on=0');time.sleep(.1);put('screen','screen_on=1');time.sleep(.15);assert not calls()
  put('stat',' '.join(['111','(miniapp)','S']+['0']*18+['99','0']));wait(lambda:len(calls())==1);time.sleep(.2);assert len(calls())==1
  assert (d/'hold.status').read_text().strip()=='111-99 1'
  (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0
  print('PASS same desktop wake/gap/repeated cycles: zero apply; new start identity restores once; target preserved')
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=3)

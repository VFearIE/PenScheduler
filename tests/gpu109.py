from pathlib import Path as P
import tempfile, time, subprocess, os
src=P('view/smooth.sh').read_text()
with tempfile.TemporaryDirectory(dir='/tmp') as tmp:
 d=P(tmp)
 def put(f,v):
  p=d/f;p.parent.mkdir(parents=True,exist_ok=True);t=p.with_suffix('.tmp');t.write_text(str(v)+'\n');t.replace(p)
 gpu='sys/class/devfreq/test.gpu/'
 for k,v in [('min_freq',200000000),('max_freq',600000000),('available_frequencies','200000000 300000000 400000000 600000000')]:put(gpu+k,v)
 temp='sys/class/thermal/thermal_zone0/temp';screen='screen';put(temp,35000);put('sys/class/thermal/thermal_zone0/type','soc-thermal');put(screen,'screen_on=1')
 put('gpu_session','321-88 C');put('proc/321/stat','321 (miniapp) S '+'0 '*18+'88 0');put('target_fps',60);put('model_mode','auto');put('extreme_mode',0)
 put('get_pcba_version','#!/bin/sh\necho Almond_V0');put('md5sum','#!/bin/sh\necho 1605307879cae1d5038e9289e3231302');
 for k in ('get_pcba_version','md5sum'):(d/k).chmod(0o700)
 script=src.replace('__DIR__',tmp).replace('/sys/class/',tmp+'/sys/class/').replace('/proc/$pid/',tmp+'/proc/$pid/').replace('/tmp/.screen_state',tmp+'/screen').replace('sleep 1','sleep 0.05');put('smooth.sh',script)
 env=dict(os.environ,PATH=tmp+':'+os.environ['PATH']);cmd=['sh',str(d/'smooth.sh')]
 assert subprocess.check_output(cmd+['probe'],env=env).strip()==b'600000000'
 def run():return subprocess.Popen(cmd,env=env,cwd=tmp)
 def check(mhz):
  limit=time.monotonic()+2
  while time.monotonic()<limit:
   if (d/(gpu+'min_freq')).read_text().strip()==str(mhz*1000000):return
   time.sleep(.02)
  raise AssertionError((mhz,(d/'smooth.state').read_text() if (d/'smooth.state').exists() else 'no worker'))
 p=run()
 try:
  check(600);assert run().wait(timeout=2)==0;put(screen,'screen_on=0');check(200);put(screen,'screen_on=1');check(600);put('target_fps',48);check(400);put('extreme_mode',1);check(600);put('target_fps',30);put(temp,61000);check(200);put(temp,51000);check(600);put(gpu+'max_freq',400000000);check(200);put(gpu+'max_freq',600000000);check(600);put('extreme_mode',0);check(200);p.wait(timeout=2);print('PASS GPU mock: normal 60/48, extreme 30, sleep/wake, thermal, cap and disable')
  put('extreme_mode',1);p=run();check(600);put(gpu+'min_freq',300000000);p.wait(timeout=2);check(300);print('PASS GPU mock: restart with saved preference and preserve foreign floor')
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=3)

"""C-mode integration with the real page JS, POSIX commands and mocked Falcon."""
import os, pathlib, socket, subprocess, tempfile, time, re
P=pathlib.Path
page=re.sub(r'^import .+$','',P('src/pages/restore/restore.vue').read_text().split('<script>')[1].split('</script>')[0].replace('export default','const page='),flags=re.M)
worker=P('view/hold.sh').read_text().replace('__CLASS__','C').replace('/tmp/.screen_state','./screen').replace('/proc/uptime','./uptime').replace('/proc/$pid/stat','./desktop.stat').replace('/var/run/miniapp-dbg.socket','./mock.sock')
worker=re.sub(r'sleep (?:[134]|"\$delay")\b?', 'sleep 0.08',worker) if False else worker.replace('sleep "$delay"','sleep 0.08').replace('sleep 4','sleep 0.1').replace('sleep 1','sleep 0.06')
js='''const fs=module.require('fs'), cp=module.require('child_process');
const $dataDir='/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data';
let fps=30;
function require(name){if(name==='bridge')return {Shell:{execAsync:async c=>({output:cp.execFileSync('/bin/sh',['-c',c.replace($dataDir,process.cwd()).replace('/proc/$p/stat','./desktop.stat').replaceAll('/proc/$p/maps','./desktop.maps')],{encoding:'utf8'})})}};
fs.appendFileSync('native.calls',name+'\\n');
return {probe:()=>JSON.stringify({ok:!fs.existsSync('probe.fail'),hasGetter:true,fps,intervalMs:Math.floor(1000/fps)}),setFps:f=>{fs.appendFileSync('native.sets',String(f)+'\\n');fps=f;return '{"ok":true}'}}}
'''+page+'''\npage.mounted.call({$page:{finish(){fs.appendFileSync('finished',String(fps)+'\\n')}}})'''
with tempfile.TemporaryDirectory(dir='/tmp') as tmp, socket.socket(socket.AF_UNIX) as sock:
 d=P(tmp);sock.bind(tmp+'/mock.sock')
 def write(f,s):
  p=d/f;p.write_text(s);p.chmod(0o700)
 def stamp(n):write('desktop.stat',' '.join(['123','(miniapp)','S']+['0']*18+[str(n),'0'])+'\n')
 def start():return subprocess.Popen(['/bin/sh',str(d/'boot.sh')],cwd=d,env=dict(os.environ,PATH=tmp+':'+os.environ['PATH']))
 def until(s):
  limit=time.monotonic()+6
  while time.monotonic()<limit:
   if (d/'hold.status').is_file() and (d/'hold.status').read_text().strip()==s:return
   time.sleep(.025)
  raise AssertionError(s)
 write('screen','screen_on=1');write('uptime','100.0 50.0')
 write('boot.sh',worker.replace('__DIR__',tmp));write('page.cjs',js);write('target_fps','48');write('model_mode','auto');stamp(111)
 write('pidof','#!/bin/sh\necho 123\n');write('get_pcba_version','#!/bin/sh\necho Almond_V0\n')
 # Shell identity commands execute for real against a synthetic maps file;
 # stat/md5sum emulate immutable files absent on the host Linux filesystem.
 write('desktop.maps','1000-2000 r-xp 00000000 00:01 123 /usr/lib/libfalcon.so\n')
 write('stat','#!/bin/sh\necho 123\n')
 write('falcon.hash','1605307879cae1d5038e9289e3231302')
 write('md5sum','#!/bin/sh\nprintf "%s  %s\\n" "$(cat falcon.hash)" "$1"\n')
 write('miniapp_cli','#!/bin/sh\n[ "$*" = "start 8001910000000099 restore" ] || exit 1\n[ -f ignore ] || node page.cjs\n')
 write('ignore','1');write('resume.ok','123-111 48 20 30 00000000-0000-0000-0000-000000000000\n')
 p=start();assert p.wait(timeout=6)==1;until('123-111 0');print('PASS stale receipt rejected even when pid, start and target match')
 (d/'ignore').unlink();p=start()
 try:
  until('123-111 1')
  initial_ticket=(d/'resume.pending').read_text();initial_finishes=(d/'finished').read_text()
  for cycle in range(3):
   write('screen','screen_on=0');time.sleep(.16);write('uptime',str(300+cycle*100)+'.0 50.0');write('screen','screen_on=1');time.sleep(.24)
   assert (d/'resume.pending').read_text()==initial_ticket and (d/'finished').read_text()==initial_finishes
  print('PASS C restore: repeated wake and time gaps create zero new page launches or tickets')
  write('target_fps','60');stamp(222);until('123-222 1');assert (d/'finished').read_text().split()==['48','60']
  (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0;print('PASS C shell -> restore.vue -> matching receipt, restart, page finish, disable')
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=4)
 # Same-board Falcon variants must complete the actual worker -> page route.
 (d/'boot.sh.disabled').rename(d/'boot.sh')
 write('falcon.hash','c27ab49651e9954547c21b2fa1c6d900')
 write('target_fps','48');stamp(333);p=start()
 try:
  until('123-333 1')
  assert (d/'finished').read_text().split()[-1]=='48'
  (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=4)
 print('PASS alternate P5 Falcon: worker -> native probe -> set/readback -> matching receipt')
 (d/'boot.sh.disabled').rename(d/'boot.sh')
 write('target_fps','60');stamp(444);write('model_mode','C');write('model_route_v110','C')
 write('get_pcba_version','#!/bin/sh\necho RK3566_Custom_V0\n');p=start()
 try:
  until('123-444 1')
  (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=4)
 print('PASS previously confirmed manual C route survives worker restore')
 # A selected independent touch enhancement is replayed on the existing boot page.
 (d/'boot.sh.disabled').rename(d/'boot.sh');write('target_fps','60');stamp(555);write('touch_gain_mode','1');p=start()
 try:
  until('123-555 1');assert not (d/'touch.resume').exists() # FPS restore no longer owns independent touch receipt
  (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=4)
 (d/'touch_gain_mode').unlink()
 print('PASS FPS restoration leaves independent touch receipt untouched')
 (d/'boot.sh.disabled').rename(d/'boot.sh');write('model_mode','auto');(d/'model_route_v110').unlink()
 write('resume.pending','123-444 60 00000000-0000-0000-0000-000000000000\n')
 def rejected():
  (d/'resume.ok').unlink(missing_ok=True);(d/'native.calls').unlink(missing_ok=True)
  subprocess.run(['node','page.cjs'],cwd=d,env=dict(os.environ,PATH=tmp+':'+os.environ['PATH']),check=True,timeout=4)
  assert not (d/'native.calls').exists();assert not (d/'resume.ok').exists()
 for board in ['Cherry-3566_V0','RK3566_Cherry_V0']:
  write('get_pcba_version','#!/bin/sh\necho '+board+'\n');rejected()
 write('get_pcba_version','#!/bin/sh\necho Almond_V0\n');write('probe.fail','1')
 (d/'native.sets').unlink(missing_ok=True);(d/'resume.ok').unlink(missing_ok=True)
 subprocess.run(['node','page.cjs'],cwd=d,env=dict(os.environ,PATH=tmp+':'+os.environ['PATH']),check=True,timeout=4)
 assert not (d/'native.sets').exists() and not (d/'resume.ok').exists()
 (d/'probe.fail').unlink()
 write('desktop.maps','1000-2000 r-xp 00000000 00:01 123 /usr/lib/libfalcon.so\n2000-3000 r-xp 00000000 00:01 124 /other/libjsapi_fpsctl_old.so\n');rejected()
 print('PASS automatic Cherry and stale module rejected; failed layout probe performs zero writes or success receipts')

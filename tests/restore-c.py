"""C-mode integration with the real page JS, POSIX commands and mocked Falcon."""
import os, pathlib, socket, subprocess, tempfile, time, re
P=pathlib.Path
page=re.sub(r'^import .+$','',P('src/pages/restore/restore.vue').read_text().split('<script>')[1].split('</script>')[0].replace('export default','const page='),flags=re.M)
worker=P('view/hold.sh').read_text().replace('__CLASS__','C').replace('/proc/$pid/stat','./desktop.stat').replace('/var/run/miniapp-dbg.socket','./mock.sock')
worker=re.sub(r'sleep (?:[134]|"\$delay")\b?', 'sleep 0.08',worker) if False else worker.replace('sleep "$delay"','sleep 0.08').replace('sleep 4','sleep 0.1').replace('sleep 1','sleep 0.06')
js='''const fs=module.require('fs'), cp=module.require('child_process');
const $dataDir='/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data';
let fps=30;
function require(name){if(name==='bridge')return {Shell:{execAsync:async c=>({output:cp.execFileSync('/bin/sh',['-c',c.replace($dataDir,process.cwd()).replace('/proc/$p/stat','./desktop.stat').replaceAll('/proc/$p/maps','./desktop.maps')],{encoding:'utf8'})})}};
fs.appendFileSync('native.calls',name+'\\n');
return {probe:()=>JSON.stringify({ok:true,hasGetter:true,fps,intervalMs:Math.floor(1000/fps)}),setFps:f=>{fps=f;return '{"ok":true}'}}}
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
  until('123-111 1');write('target_fps','60');stamp(222);until('123-222 1');assert (d/'finished').read_text().split()==['48','60']
  (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0;print('PASS C shell -> restore.vue -> matching receipt, restart, page finish, disable')
 finally:
  if p.poll() is None:p.terminate();p.wait(timeout=4)
 # A stale valid resume request cannot authorize Cherry or an unverified P5.
 (d/'boot.sh.disabled').rename(d/'boot.sh')
 write('resume.pending','123-222 60 00000000-0000-0000-0000-000000000000\n')
 def rejected():
  (d/'resume.ok').unlink(missing_ok=True);(d/'native.calls').unlink(missing_ok=True)
  subprocess.run(['node','page.cjs'],cwd=d,env=dict(os.environ,PATH=tmp+':'+os.environ['PATH']),check=True,timeout=4)
  assert not (d/'native.calls').exists();assert not (d/'resume.ok').exists()
 for board in ['Cherry-3566_V0','RK3566_Cherry_V0']:
  write('get_pcba_version','#!/bin/sh\necho '+board+'\n');rejected()
 write('get_pcba_version','#!/bin/sh\necho Almond_V0\n')
 write('falcon.hash','3125cef087dd8df1f3fe98166201a2a0');rejected()
 write('falcon.hash','1605307879cae1d5038e9289e3231302')
 write('desktop.maps','1000-2000 r-xp 00000000 00:01 123 /usr/lib/libfalcon.so\n2000-3000 r-xp 00000000 00:01 124 /other/libjsapi_fpsctl_old.so\n');rejected()
 print('PASS restore page rejects Cherry, unverified Falcon and stale fpsctl before native require; always finishes')

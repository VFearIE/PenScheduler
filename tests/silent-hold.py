import os,tempfile,subprocess,time
from pathlib import Path
src=Path('view/hold.sh').read_text()
for enabled in [False,True]:
 with tempfile.TemporaryDirectory(dir='/tmp') as t:
  d=Path(t);(d/'assets').mkdir()
  def put(n,s):p=d/n;p.write_text(s);p.chmod(0o700)
  put('pidof','#!/bin/sh\necho 123\n');put('desktop.stat','123 (miniapp) S '+'0 '*18+'456 0\n')
  put('assets/speaker-control.sh','#!/bin/sh\n[ "$1" = boot ] || exit 1\necho boot >> "'+t+'/silent.calls"\n')
  put('silent_mode','1\n' if enabled else '0\n')
  put('boot.sh',src.replace('__DIR__',t).replace('__CLASS__','S').replace('/proc/$pid/stat',t+'/desktop.stat').replace('sleep 4','sleep 0.08').replace('sleep "$delay"','sleep 0.03'))
  p=subprocess.Popen(['sh','boot.sh'],cwd=t,env={**os.environ,'PATH':t+':'+os.environ['PATH']},stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
  try:
   until=time.monotonic()+3
   while time.monotonic()<until:
    if (d/'hold.status').exists() and (d/'hold.status').read_text().strip()=='123-456 1':break
    time.sleep(.02)
   else:raise AssertionError('silent-only startup unconfirmed')
   time.sleep(.25)
   assert not (d/'target_fps').exists()
   assert ((d/'silent.calls').read_text().splitlines() if (d/'silent.calls').exists() else [])==(['boot'] if enabled else [])
   (d/'boot.sh').rename(d/'boot.sh.disabled');assert p.wait(timeout=3)==0
  finally:
   if p.poll() is None:p.terminate();p.wait(timeout=3)
print('PASS silent-only boot: no target FPS or native call; mute once only when selected; no periodic audio polling; disable releases singleton')

#!/usr/bin/env python3
"""Host-only integration: all paths rewritten into TemporaryDirectory.
The compiled fake loader never opens ALSA or connects to any device.
python3 tests/speaker-watch.py
"""
from pathlib import Path
import os, signal, subprocess, tempfile, time

ROOT = Path(__file__).resolve().parents[1]
FAKE = r'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <fcntl.h>
static volatile sig_atomic_t stop;
static void done(int n) { (void)n; stop=1; }
int main(int argc,char **argv) {
 if(argc!=3)return 2;
 char path[1024]; snprintf(path,sizeof(path),"%s/live",STATE);
 if(!strcmp(argv[2],"hold")) {
  signal(SIGTERM,done); signal(SIGINT,done);
  FILE *f=fopen(path,"w");if(!f)return 1;fprintf(f,"%d",getpid());fclose(f);
  char log[1024];snprintf(log,sizeof(log),"%s/spawns",STATE);
  f=fopen(log,"a");if(f){fputs("hold\n",f);fclose(f);}
  while(!stop)pause(); unlink(path);return 0;
 }
 FILE *f=fopen(path,"r"); int pid=0;if(f){int n=fscanf(f,"%d",&pid);(void)n;fclose(f);}
 char unsupported[1024];snprintf(unsupported,sizeof(unsupported),"%s/unsupported",STATE);if(!access(unsupported,F_OK))return 2;
 if(!strcmp(argv[2],"status")){puts(pid>1 && !kill(pid,0)?"blocked":"ready");return 0;}
 if(!strcmp(argv[2],"restore")){if(pid>1 && !kill(pid,0))return 1;unlink(path);return 0;}
 return 2;
}
'''

def eventually(check, message, seconds=3):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if check():
            return
        time.sleep(.025)
    raise AssertionError(message)

with tempfile.TemporaryDirectory(prefix='ps112-audio-') as tmp:
    top=Path(tmp); assets=top/'assets'; assets.mkdir(); state=top/'state'; state.mkdir(mode=0o700)
    c=top/'fake.c'; c.write_text(FAKE)
    loader=top/'loader'
    subprocess.run(['gcc','-std=gnu11','-Wall','-Wextra','-Wno-misleading-indentation',f'-DSTATE="{state}"',str(c),'-o',str(loader)],check=True)
    script=assets/'speaker-control.sh'
    source=(ROOT/'view/speaker-control.sh').read_text().replace('state=/run/pen-speaker-control',f'state={state}').replace('loader=/lib/ld-linux-aarch64.so.1',f'loader={loader}').replace('sleep 30 8>&- &','sleep 0.15 8>&- &')
    script.write_text(source); script.chmod(0o700)
    processes=[]
    def command(action):
        return subprocess.run(['/bin/sh',str(script),action],text=True,capture_output=True,timeout=5).stdout.strip()
    def pid(name):
        return int((state/name).read_text().split()[0])
    def running(n):
        try:
            fields=Path(f'/proc/{n}/stat').read_text().split(') ',1)[1].split()
            return fields[0]!='Z'
        except (FileNotFoundError, ProcessLookupError):
            return False
    try:
        assert command('status')=='ready integrated'
        assert not (state/'enabled').exists() and not (state/'watcher.pid').exists()
        (state/'enabled').touch()
        assert command('status')=='interrupted integrated','runtime intent hidden by ready'
        assert command('restore')=='ready integrated'
        assert command('boot')=='' and not (state/'enabled').exists()
        (top/'reset.pending').touch()
        assert command('disable')=='error stopped'
        assert command('boot')=='' and not (state/'enabled').exists()
        (top/'reset.pending').unlink()
        assert command('disable')=='blocked integrated'
        eventually(lambda:(state/'watcher.pid').exists(),'watcher not recorded')
        first=pid('holder.pid'); watcher=pid('watcher.pid'); processes += [first,watcher]
        count=(state/'spawns').read_text().count('hold')
        assert command('disable')=='blocked integrated'
        time.sleep(.25)
        assert (state/'spawns').read_text().count('hold')==count,'duplicate holder'
        os.kill(first,signal.SIGKILL)
        eventually(lambda:pid('holder.pid')!=first,'dead holder not rebuilt')
        second=pid('holder.pid'); processes.append(second)
        eventually(lambda:command('status')=='blocked integrated','rebuilt holder not ready')
        assert command('restore')=='ready integrated'
        assert not (state/'enabled').exists()
        eventually(lambda:not running(second) and not running(watcher),'restore left owned processes')
        after=(state/'spawns').read_text()
        time.sleep(.3)
        assert (state/'spawns').read_text()==after,'reapplied after restore'
        assert command('disable')=='blocked integrated'
        eventually(lambda:(state/'watcher.pid').exists(),'second watcher not recorded')
        holder=pid('holder.pid'); watcher=pid('watcher.pid'); processes += [holder,watcher]
        assert command('restore')=='ready integrated'
        # Forged records refer to an unrelated live process with valid start
        # time. Full argv ownership must still reject termination.
        unrelated=subprocess.Popen(['/bin/sleep','10']); processes.append(unrelated.pid)
        birth=Path(f'/proc/{unrelated.pid}/stat').read_text().split(') ',1)[1].split()[19]
        for name in ['holder.pid','watcher.pid']:
            (state/name).write_text(f'{unrelated.pid} {birth}\n')
        assert command('restore')=='ready integrated'
        assert unrelated.poll() is None,'foreign process killed'
        # stale/reused PID with wrong birth is also rejected.
        (state/'holder.pid').write_text(f'{unrelated.pid} 1\n')
        assert command('restore')=='ready integrated' and unrelated.poll() is None
        unrelated.terminate(); unrelated.wait(timeout=2)
        (state/'unsupported').touch()
        assert command('status')=='error unsupported'
        assert command('restore')=='ready integrated'
        (state/'previous').write_bytes(b'snapshot')
        assert command('restore')=='error route','unresolved snapshot hidden'
        (state/'previous').unlink()
        (state/'unsupported').unlink()
        assert command('disable')=='blocked integrated'
        eventually(lambda:(state/'watcher.pid').exists(),'reset watcher missing')
        holder=pid('holder.pid'); watcher=pid('watcher.pid'); processes += [holder,watcher]
        (top/'reset.pending').touch()
        eventually(lambda:not running(holder) and not running(watcher),'reset marker failed to cancel watcher')
        assert command('restore')=='ready integrated'
        (top/'reset.pending').unlink()
    finally:
        (state/'enabled').unlink(missing_ok=True)
        for n in processes:
            if running(n):
                try: os.kill(n,signal.SIGTERM)
                except ProcessLookupError: pass
    print('PASS host-only watcher: opt-in, duplicate suppression, dead holder recovery, restore cancellation, PID birth/argv ownership; no device/audio operations')

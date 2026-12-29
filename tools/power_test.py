#!/usr/bin/env python3
"""Safety regression tests: production state machine, mock mount/sysfs, real fake-PID signals."""
from pathlib import Path
import json,os,shutil,signal,subprocess,time,re
import fcntl
_test_lock=open('/tmp/psawake-unit-test.lock','w');fcntl.flock(_test_lock,fcntl.LOCK_EX)
ROOT=Path(__file__).resolve().parents[1];T=Path('/tmp/psawake-unit');BIN=T/'awake-test'
def rmerror(func,path,exc):
 if not isinstance(exc[1],FileNotFoundError):raise exc[1]
if T.exists():shutil.rmtree(T,onerror=rmerror)
T.mkdir(mode=0o700)
flags=['gcc','-std=c11','-Os','-Wall','-Wextra','-Werror','-Wno-misleading-indentation']
subprocess.run(flags+['-o',str(BIN),str(ROOT/'native/power/test_main.c'),str(ROOT/'native/power/profiles.c')],check=True)
profile_bin=T/'profiles-test'
subprocess.run(flags+['-o',str(profile_bin),str(ROOT/'native/power/profiles_test.c'),str(ROOT/'native/power/profiles.c')],check=True)
subprocess.run([str(profile_bin)],check=True)
idle_source='#include <signal.h>\n#include <unistd.h>\nstatic void reload(int s){(void)s;}\nint main(void){signal(SIGUSR1,reload);for(;;)pause();}\n'
(T/'idle.c').write_text(idle_source)
subprocess.run(['gcc','-o',str(T/'input-event-daemon'),str(T/'idle.c')],check=True)
profile=(ROOT/'native/power/profiles.c').read_text()
base=T/'reviewed';base.mkdir()
for name in ('sleep','config','handle'):
 match=re.search(r'static const unsigned char x_'+name+r'\[\] = \{([0-9,]+)\};',profile);assert match
 filename={'sleep':'__usr__bin__system_sleep_wakeup','config':'__etc__input-event-daemon.conf','handle':'__usr__bin__input-event-handle'}[name]
 (base/filename).write_bytes(bytes(map(int,match[1].split(','))))
for name,src in [('stock-sleep','__usr__bin__system_sleep_wakeup'),('config','__etc__input-event-daemon.conf'),('handle','__usr__bin__input-event-handle')]:
 shutil.copyfile(base/src,T/name)
 if name!='config':(T/name).chmod(0o700)
p=T/'sys/firmware/devicetree/base';p.mkdir(parents=True);(p/'compatible').write_bytes(b'rockchip,rk3562-y02-v10\0rockchip,rk3562\0')
p=T/'sys/devices/system/cpu/cpufreq/policy0';p.mkdir(parents=True);(p/'scaling_governor').write_text('performance\n')
state=T/'state';state.mkdir(mode=0o700)
(T/'recovery').write_bytes(b'#!/bin/sh\n# Never executed.\nexit 0\n');(T/'recovery').chmod(0o700)
idle=subprocess.Popen([str(T/'input-event-daemon')]);owner=subprocess.Popen(['sleep','120'])
start=lambda p:Path(f'/proc/{p}/stat').read_text().rsplit(')',1)[1].split()[19]
count=0

def call(action,*args,ok=True):
 r=subprocess.run([str(BIN),action,str(state),*map(str,args)],capture_output=True,text=True,timeout=7)
 d=json.loads(r.stdout);assert bool(r.returncode==0)==ok,(action,r.returncode,d);assert d['ok']==ok,(action,d);return d

def check(name,fn):
 global count
 fn();count+=1;print('PASS',name,flush=True)

def assert_(value):assert value

def statechar():return 'T' if (T/f'stopped-{idle.pid}').exists() else 'S'

def released():
 for _ in range(40):
  if not (T/'mount-id').exists() and statechar()!='T':
   result=subprocess.run([str(BIN),'status',str(state)],capture_output=True,text=True,timeout=7)
   status=json.loads(result.stdout)
   if status['ok'] and not status['protected'] and not (state/'cleanup.receipt').exists():return
  time.sleep(.1)
 raise AssertionError('not restored')
try:
 check('probe exact profile',lambda:assert_(call('probe')['reason']=='reviewed-stock-profile'))
 original_config=(T/'config').read_bytes()
 for off in (60,180,1800,86400):
  values=iter((off-30,off,off+600))
  dynamic=re.sub(rb'(?m)^\d+s =',lambda _:str(next(values)).encode()+b's =',original_config)
  (T/'config').write_bytes(dynamic)
  check('dynamic idle '+str(off)+' protects and restores',lambda:(assert_(call('user-on')['protected']),call('user-off'),released()))
  assert (T/'config').read_bytes()==dynamic
 (T/'config').write_text('foreign config\n')
 check('child startup preserves config mismatch reason',lambda:assert_(call('user-on',ok=False)['reason']=='input-config-mismatch'))
 (T/'config').write_bytes(original_config)
 # Exercise the actual previous release service before upgrading the client.
 legacy=T/'legacy';legacy.mkdir()
 for name in ['profiles.h','test_backend.h','input_config_match.h']:
  shutil.copyfile(ROOT/'native/power'/name,legacy/name)
 (legacy/'awake.c').write_bytes(subprocess.check_output(['git','show','adfaa7e710becbf944f680f3442a76ee1d3b45b2:native/power/awake.c'],cwd=ROOT))
 (legacy/'test_main.c').write_bytes((ROOT/'native/power/test_main.c').read_bytes())
 legacybin=legacy/'awake-test'
 subprocess.run(flags+['-o',str(legacybin),str(legacy/'test_main.c'),str(ROOT/'native/power/profiles.c')],check=True)
 old=subprocess.run([str(legacybin),'user-on',str(state)],capture_output=True,text=True,check=True)
 oldstatus=json.loads(old.stdout);assert oldstatus['protected'] and statechar()=='T'
 migrated=call('maintain')
 check('actual released STOP service migrates without dropping saved user choice',lambda:assert_(migrated['protected'] and migrated['user'] and migrated['service_pid']!=oldstatus['service_pid'] and statechar()=='S'))
 check('new cleanup receipt never owns an input STOP',lambda:assert_((state/'cleanup.receipt').read_text().split()[-2:] == ['0','1']))
 call('user-off');released()
 check('user owner activates independent service',lambda:assert_(call('user-on')['protected'] and statechar()=='S'))
 check('assist acquire overlaps user',lambda:assert_(call('assist-acquire',owner.pid,start(owner.pid),6)['assist']))
 check('user-off preserves active assist',lambda:assert_(call('user-off')['protected']))
 check('user-on restores persistent owner',lambda:assert_(call('user-on')['user']))
 check('assist-release preserves user',lambda:assert_(call('assist-release',owner.pid,start(owner.pid))['protected']))
 check('final user-off restores exactly original',lambda:(call('user-off'),released(),assert_((T/'stock-sleep').read_bytes()==(base/'__usr__bin__system_sleep_wakeup').read_bytes())))
 call('assist-acquire',owner.pid,start(owner.pid),5)
 time.sleep(5.4);released()
 check('lease expiry restores without request replay',lambda:assert_(not call('status')['protected']))
 check('expired renew cannot resurrect',lambda:call('assist-renew',owner.pid,start(owner.pid),5,ok=False))
 call('assist-acquire',owner.pid,start(owner.pid),30);owner.terminate();owner.wait();released()
 check('owner death restores',lambda:assert_(not call('status')['protected']))
 owner=subprocess.Popen(['sleep','120'])
 check('reused PID start rejected',lambda:call('assist-acquire',owner.pid,int(start(owner.pid))+1,5,ok=False))
 call('user-on');call('assist-acquire',owner.pid,start(owner.pid),30);call('reset');released()
 check('reset revokes both owners',lambda:assert_(not call('status')['user'] and not call('status')['assist']))
 check('renew after reset cannot resurrect',lambda:call('assist-renew',owner.pid,start(owner.pid),30,ok=False))
 call('user-on');svc=call('status')['service_pid'];os.kill(svc,signal.SIGKILL);released()
 check('SIGKILL service watchdog restores original',lambda:assert_(not call('status')['protected']))
 call('maintain');svc=call('status')['service_pid'];(T/'service-hang').touch();time.sleep(4.5);released();(T/'service-hang').unlink()
 check('hung service watchdog kills exact service before rollback',lambda:assert_(not call('status')['protected']))
 try:os.kill(svc,signal.SIGCONT)
 except ProcessLookupError:pass
 time.sleep(.2);check('late CONT cannot reapply after watchdog cleanup',lambda:assert_(not (T/'mount-id').exists()))
 call('maintain');copy=T/'awake-sidecar';shutil.copyfile(BIN,copy);copy.chmod(0o700)
 side=subprocess.run([str(copy),'status',str(state)],capture_output=True,text=True,check=True)
 check('sidecar inode differs yet shares same service',lambda:assert_(json.loads(side.stdout)['protected']))
 call('reset');released()
 (T/'fail-mount').touch()
 check('mount failure is explicit and rolls back intent',lambda:assert_(not call('user-on',ok=False)['user']))
 released();(T/'fail-mount').unlink()
 (T/f'stopped-{idle.pid}').touch()
 check('third party STOP untouched',lambda:call('user-on',ok=False))
 assert statechar()=='T';(T/f'stopped-{idle.pid}').unlink()
 (T/'config').write_text('foreign config\n')
 check('foreign config rejected untouched',lambda:call('user-on',ok=False))
 assert (T/'config').read_text()=='foreign config\n';shutil.copyfile(base/'__etc__input-event-daemon.conf',T/'config')
 call('user-on');(T/'mount-id').write_text('78\n');call('user-off')
 check('foreign mount id not unmounted',lambda:assert_((T/'mount-id').read_text()=='78\n'))
 # Emulator residue deliberately restored here, no production cleanup touches it.
 (T/'stock-sleep').unlink();(T/'original').rename(T/'stock-sleep');(T/'mount-id').unlink()
 for fault in ('fail-umount',):
  call('user-on');(T/fault).touch()
  check(f'{fault} user-off cannot report cleanup success',lambda:call('user-off',ok=False))
  assert (state/'cleanup.receipt').exists()
  check(f'{fault} reset remains incomplete while fault persists',lambda:call('reset',ok=False))
  (T/fault).unlink();released();call('reset')
  check(f'{fault} watchdog retries and clears durable receipt',lambda:assert_(not (state/'cleanup.receipt').exists()))
 for fault in ('fail-umount',):
  call('assist-acquire',owner.pid,start(owner.pid),30);(T/fault).touch()
  check(f'{fault} assist-release cannot report success',lambda:call('assist-release',owner.pid,start(owner.pid),ok=False))
  (T/fault).unlink();released();call('reset')
 call('user-on');svc=call('status')['service_pid'];children=[]
 for entry in Path('/proc').iterdir():
  if not entry.name.isdigit():continue
  try:
   fields=(entry/'stat').read_text().rsplit(')',1)[1].split()
   if int(fields[1])==svc:children.append(int(entry.name))
  except (OSError,ValueError):pass
 assert children
 (T/'fail-umount').touch();call('user-off',ok=False)
 for child in children:
  try:os.kill(int(child),signal.SIGKILL)
  except ProcessLookupError:pass
 os.kill(svc,signal.SIGKILL);time.sleep(.1)
 (T/'fail-umount').unlink()
 check('orphan receipt recovers exact owned mount after both processes die',lambda:(call('reset'),released(),assert_(not (state/'cleanup.receipt').exists())))
 check('no fake audio markers or sys_config calls',lambda:assert_(all(x not in (ROOT/'native/power/awake.c').read_text() for x in ['mp3playing','of_keep_awake','freq_adj high','86400','execlp("hal-screen'])))
 assert count==34,count  # New mode keeps input daemon running; legacy STOP injections are omitted.
 # A second board has its own state root; never reuse a first board's status.
 state=T/'longlife-state';state.mkdir(mode=0o700)
 compatible=T/'sys/firmware/devicetree/base/compatible'
 compatible.write_bytes(b'rockchip,rk3562-y02-1-v10\0rockchip,rk3562\0')
 for name in ('sleep','config','handle'):
  match=re.search(r'static const unsigned char longlife_'+name+r'\[\] = \{([0-9,]+)\};',profile);assert match
  (T/('stock-sleep' if name=='sleep' else name)).write_bytes(bytes(map(int,match[1].split(','))))
 check('longlife exact profile probe and output',lambda:assert_(call('probe')['profile']=='RK3562_Y02-1_V0'))
 for name in ('stock-sleep','config','handle'):
  target=T/name;original=target.read_bytes();target.write_bytes(original+b'\n')
  check('longlife benign '+name+' variation uses capability',lambda:assert_(call('probe')['profile']=='idle-capability'))
  assert target.read_bytes()==original+b'\n';target.write_bytes(original)
 compatible.write_bytes(b'rockchip,rk3562-y02-1-v11\0rockchip,rk3562\0')
 check('longlife new revision uses idle capability',lambda:assert_(call('probe')['identity_match']=='idle-capability'))
 compatible.write_bytes(b'rockchip,rk3562-y02-1-v10\0rockchip,rk3566\0')
 check('longlife unrelated SoC uses same idle capability',lambda:assert_(call('probe')['identity_match']=='idle-capability'))
 compatible.write_bytes(b'rockchip,rk3562-y02-1-v10\0rockchip,rk3562\0')
 check('longlife expiring assist activates exact profile',lambda:assert_(call('assist-acquire',owner.pid,start(owner.pid),5)['profile']=='RK3562_Y02-1_V0' and statechar()=='S'))
 time.sleep(5.4);released()
 check('longlife expiry restores without persistent intent',lambda:assert_(not call('status')['protected'] and not call('status')['user'] and not (state/'cleanup.receipt').exists()))
 longlife_checks=count-34
 # Space One has independent state and exact input/sleep bytes. Never execute
 # any embedded script: the production backend's mount operations are mocked.
 space_start=count
 state=T/'space-one-state';state.mkdir(mode=0o700)
 compatible.write_bytes(b'rockchip,rk3562-y03-v10\0rockchip,rk3562\0')
 stock={}
 for name in ('sleep','config','handle'):
  match=re.search(r'static const unsigned char space_one_'+name+r'\[\] = \{([0-9,]+)\};',profile);assert match
  target='stock-sleep' if name=='sleep' else name
  stock[target]=bytes(map(int,match[1].split(',')));(T/target).write_bytes(stock[target])
 check('Space One exact probe and output',lambda:assert_(call('probe')['profile']=='RK3562_Y03_V0'))
 for name in ('stock-sleep','config','handle'):
  target=T/name;target.write_bytes(stock[name]+b'\n')
  if(name in ('stock-sleep','handle')):
   check('Space One benign '+name+' bytes use capability',lambda:assert_(call('user-on')['profile']=='idle-capability'))
   call('user-off');released()
  else:
   check('Space One config formatting retains reviewed boundary',lambda:assert_(call('user-on')['profile']=='idle-capability'))
   call('user-off');released()
  assert not (T/'mount-id').exists() and not (state/'cleanup.receipt').exists()
  assert not call('status')['user'] and target.read_bytes()==stock[name]+b'\n'
  target.write_bytes(stock[name])
 for label,bad in [('wrong SoC',b'rockchip,rk3562-y03-v10\0rockchip,rk3566\0'),('wrong revision',b'rockchip,rk3562-y03-v11\0rockchip,rk3562\0')]:
  compatible.write_bytes(bad)
  check('Space One '+label+' uses idle capability',lambda:assert_(call('probe')['identity_match']=='idle-capability'))
 compatible.write_bytes(b'rockchip,rk3562-y03-v10\0rockchip,rk3562\0')
 (T/'config').write_bytes(stock['config'].replace(b'KEYPAD_SLIDE:1 =',b'KEYPAD_SLIDE:2 ='))
 check('Space One unknown switch rule refused',lambda:assert_(call('probe',ok=False)['reason']=='input-config-mismatch'))
 (T/'config').write_bytes(stock['config'].replace(b'hyn_ts',b'sitronix_ts_spi'))
 check('Space One alternate touch listener admitted structurally',lambda:assert_(call('probe')['profile']=='idle-capability'))
 (T/'config').write_bytes(stock['config'])
 for off in (60,1800):
  values=iter((off-30,off,off+600))
  dynamic=re.sub(rb'(?m)^\d+s =',lambda _:str(next(values)).encode()+b's =',stock['config'])
  (T/'config').write_bytes(dynamic)
  check('Space One dynamic Idle '+str(off)+' protects without STOP',lambda:assert_(call('user-on')['protected'] and statechar()=='S' and (state/'cleanup.receipt').read_text().split()[-2:]==['0','1']))
  # The consume-only wrapper exits without replay and is the only bound file.
  subprocess.run(['/bin/sh',str(T/'stock-sleep')],check=True,timeout=2)
  call('user-off');released()
  check('Space One dynamic Idle '+str(off)+' restores all exact bytes',lambda:assert_((T/'stock-sleep').read_bytes()==stock['stock-sleep'] and (T/'handle').read_bytes()==stock['handle'] and (T/'config').read_bytes()==dynamic and statechar()=='S'))
 (T/'config').write_bytes(stock['config'])
 check('Space One expiring assist uses index 3',lambda:assert_(call('assist-acquire',owner.pid,start(owner.pid),5)['profile']=='RK3562_Y03_V0' and statechar()=='S'))
 # service.status stores the append-only numeric profile across helper copies.
 check('Space One persisted service profile index is 3',lambda:assert_((state/'service.status').read_text().split()[7]=='3'))
 time.sleep(5.4);released()
 check('Space One assist expiry restores exact stock without intent',lambda:assert_(not call('status')['protected'] and not call('status')['user'] and not call('status')['assist'] and not (state/'cleanup.receipt').exists() and all((T/name).read_bytes()==data for name,data in stock.items())))
 call('user-on');call('assist-acquire',owner.pid,start(owner.pid),30)
 check('Space One user-off preserves assist protection',lambda:assert_(call('user-off')['protected'] and call('status')['assist']))
 call('user-on');call('assist-release',owner.pid,start(owner.pid))
 check('Space One assist-release preserves user protection',lambda:assert_(call('status')['protected'] and call('status')['user']))
 call('reset');released()
 check('Space One reset restores stock and revokes both owners',lambda:assert_(not call('status')['protected'] and not call('status')['user'] and not call('status')['assist'] and not (state/'cleanup.receipt').exists() and all((T/name).read_bytes()==data for name,data in stock.items())))
 space_checks=count-space_start
 capability_start=count
 state=T/'capability-state';state.mkdir(mode=0o700)
 actual=b'vendor,unlisted-board-v99\0vendor,new-soc\0';compatible.write_bytes(actual)
 unknown_sleep=b'#!/bin/sh\n# Entire unknown source remains opaque and must never execute.\necho UNSAFE > /tmp/psawake-unit/UNKNOWN-EXECUTED\n'
 (T/'stock-sleep').write_bytes(unknown_sleep);(T/'stock-sleep').chmod(0o700)
 (T/'handle').write_bytes(b'#!/bin/sh\n# different vendor input handler\nexit 0\n');(T/'handle').chmod(0o700)
 probe=call('probe')
 check('unlisted board and SoC admitted by Idle structure alone',lambda:assert_(probe['profile']=='idle-capability' and probe['compatible_hex']==actual.hex()))
 check('unknown script never executed during capability inspection',lambda:assert_(not (T/'UNKNOWN-EXECUTED').exists()))
 check('capability assist acquire uses shared guard without STOP',lambda:assert_(call('assist-acquire',owner.pid,start(owner.pid),30)['protected'] and statechar()=='S'))
 check('capability real identity receipt persists raw DT and mode',lambda:assert_((state/'profile.identity').read_text().split()[-2:]==['idle-capability',actual.hex()]))
 call('assist-release',owner.pid,start(owner.pid));released()
 check('capability release restores unknown source exactly without execution',lambda:assert_((T/'stock-sleep').read_bytes()==unknown_sleep and not (T/'UNKNOWN-EXECUTED').exists()))
 for label,bad in [('chained',stock['config'].replace(b'= system_sleep_wakeup',b'= system_sleep_wakeup; reboot')),('alternate suspend',stock['config'].replace(b'= system_sleep_wakeup',b'= echo mem > /sys/power/state'))]:
  (T/'config').write_bytes(bad)
  check('capability '+label+' refuses before mount',lambda:assert_(call('user-on',ok=False)['reason']=='capability-idle-chain'))
  released();assert not call('status')['user'] and not (T/'mount-id').exists()
 (T/'config').write_bytes(stock['config']);call('user-on')
 (T/'config').write_bytes(stock['config'].replace(b'= system_sleep_wakeup',b'= reboot'))
 time.sleep(1.3);released()
 check('live capability config escape withdraws own gate',lambda:assert_(not call('status')['protected'] and (T/'stock-sleep').read_bytes()==unknown_sleep))
 call('reset');(T/'config').write_bytes(stock['config'])
 (T/'stock-sleep').chmod(0o777)
 check('capability writable sleep target refused',lambda:assert_(call('probe',ok=False)['reason']=='capability-sleep-file'))
 (T/'stock-sleep').chmod(0o700)
 (T/'stock-sleep').write_bytes(b'#!/usr/bin/python3\nprint(1)\n')
 check('capability unsupported interpreter refused',lambda:assert_(call('probe',ok=False)['reason']=='capability-sleep-file'))
 (T/'stock-sleep').write_bytes(unknown_sleep)
 (T/'recovery').chmod(0o777)
 check('capability unsafe recovery file refused',lambda:assert_(call('probe',ok=False)['reason']=='capability-recovery-file'))
 (T/'recovery').chmod(0o700)
 print(json.dumps({'passed':count,'failed':0,'legacy_stop_migration_checks':2,'current_mode_checks':34,'dynamic_config_checks':5,'longlife_checks':longlife_checks,'space_one_checks':space_checks,'capability_checks':count-capability_start,'coverage':'owner overlap/death/expiry/reset/PID reuse/watchdog/foreign mutations/exact profile/device-independent bounded Idle capability'}))
finally:
 try:call('reset')
 except Exception:pass
 for p in (idle,owner):
  if p.poll() is None:
   try:os.kill(p.pid,signal.SIGCONT);p.terminate();p.wait(timeout=2)
   except ProcessLookupError:pass

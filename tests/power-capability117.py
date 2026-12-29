#!/usr/bin/env python3
from pathlib import Path
import ctypes,re,subprocess,tempfile
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='ps-idle-capability-') as temp:
 p=Path(temp);(p/'test.c').write_text('#include "idle_capability.h"\nint check(const unsigned char*b,size_t n){const char *why;return power_idle_capability(b,n,&why);}\n')
 subprocess.run(['gcc','-std=c11','-Wall','-Wextra','-Werror','-Wno-misleading-indentation','-shared','-fPIC','-I',str(root/'native/power'),str(p/'test.c'),'-o',str(p/'test.so')],check=True)
 fn=ctypes.CDLL(str(p/'test.so')).check;fn.argtypes=[ctypes.c_char_p,ctypes.c_size_t];fn.restype=ctypes.c_int
 source=(root/'native/power/profiles.c').read_text();count=0
 def check(label,data,want):
  global count
  assert bool(fn(data,len(data)))==want,label;count+=1
 for prefix in ('x','longlife','space_one'):
  m=re.search(r'static const unsigned char '+prefix+r'_config\[\] = \{([0-9,]+)\};',source);base=bytes(map(int,m[1].split(',')))
  check(prefix,base,True)
  check(prefix+' listener independent',base.replace(b'/dev/input/by-path/led_control',b'/dev/input/by-path/vendor-new-hardware'),True)
  check(prefix+' comments blank',b'# new firmware comment\n\n'+base+b'\n',True)
  check(prefix+' absolute entry',base.replace(b'= system_sleep_wakeup',b'= /usr/bin/system_sleep_wakeup'),True)
  for label,old,new in [('chained shutdown',b'= system_sleep_wakeup',b'= system_sleep_wakeup; reboot'),('pipeline',b'= system_sleep_wakeup',b'= cat | system_sleep_wakeup'),('expansion',b'= system_sleep_wakeup',b'= $(system_sleep_wakeup)'),('background',b'= system_sleep_wakeup',b'= system_sleep_wakeup &'),('other sleep',b'= system_sleep_wakeup',b'= other_sleep'),('direct mem',b'= system_sleep_wakeup',b'= echo mem > /sys/power/state'),('shell wrapper',b'= system_sleep_wakeup',b'= sh -c system_sleep_wakeup'),('reset extra',b'reset = hal-screen reset;',b'reset = reboot; hal-screen reset;'),('missing deep',b'= system_sleep_wakeup',b'= hal-screen reset'),('duplicate section',b'[Idle]',b'[Idle]\n[Idle]'),('active key',b'[Keys]',b'[Keys]\nPOWER = reboot'),('unknown section',b'[Extend]',b'[Danger]'),('negative time',b'150s =',b'-1s ='),('out of order',b'150s =',b'2147483647s =')]:
   changed=base.replace(old,new)
   if changed!=base:check(prefix+' '+label,changed,False)
  check(prefix+' NUL',base+b'\0',False)
  check(prefix+' CRLF',base.replace(b'\n',b'\r\n'),False)
  check(prefix+' duplicate deep',base.replace(b'reset =',b'9999s = system_sleep_wakeup\nreset ='),False)
 print('PASS',count,'bounded Idle capability parser cases; unknown shell and alternate suspend paths refused')

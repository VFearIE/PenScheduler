#!/usr/bin/env python3
from pathlib import Path
import ctypes,re,subprocess,tempfile,sys
R=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(R/'tools'))
from power_profiles import PROFILE_SPECS
with tempfile.TemporaryDirectory(prefix='ps-idle-config-') as temp:
 t=Path(temp);src=t/'test.c';src.write_text('#include "input_config_match.h"\nint check(const unsigned char*a,size_t an,const unsigned char*b,size_t bn){return stock_idle_config_matches(a,an,b,bn);}\n')
 subprocess.run(['cc','-std=c11','-Wall','-Wextra','-Werror','-shared','-fPIC','-I',str(R/'native/power'),str(src),'-o',str(t/'test.so')],check=True)
 fn=ctypes.CDLL(str(t/'test.so')).check;fn.argtypes=[ctypes.c_char_p,ctypes.c_size_t,ctypes.c_char_p,ctypes.c_size_t];fn.restype=ctypes.c_int
 data=(R/'native/power/profiles.c').read_text();count=0
 def check(label,current,base,want):
  global count
  assert bool(fn(current,len(current),base,len(base)))==want,label
  count+=1
 for prefix,*_ in PROFILE_SPECS:
  raw=re.search(r'static const unsigned char '+prefix+r'_config\[\] = \{([0-9,]+)\};',data);assert raw
  base=bytes(map(int,raw[1].split(',')))
  def config(bright):
   values=iter([bright-30,bright,bright+600]);return re.sub(rb'(?m)^\d+s =',lambda m:str(next(values)).encode()+b's =',base)
  check(prefix+' exact',base,base,True)
  for bright in [30,60,180,600,1800,86400]:check(prefix+str(bright),config(bright),base,True)
  good=config(180)
  for name,valid in [('offset3',good.replace(b'780s =',b'183s =')),('large',config(86401)),('custom-timers',good.replace(b'150s =',b'151s ='))]:check(prefix+' accept '+name,valid,base,True)
  for name,bad in [('command',good.replace(b'hal-screen down',b'hal-screen off')),('reload',good.replace(b'reset =',b'reset = reboot;')),('extra',good+b'\n'),('delete',good.replace(b'780s =',b'')),('overflow',good.replace(b'150s =',b'2147483648s =')),('order',good.replace(b'hal-screen down',b'system_sleep_wakeup')),('NUL',good+b'\0'),('bad-number',good.replace(b'150s =',b'-1s ='))]:check(prefix+' reject '+name,bad,base,False)
 print('PASS',count,'dynamic stock idle configurations: original bytes, variable times and offsets; altered commands/sections/order/overflow refused')

from pathlib import Path
import subprocess,tempfile
r=Path(__file__).resolve().parents[1]
source=r'''#include <assert.h>
#include "native/power/sleep_process.h"
#define C(v,expected) assert(sleep_invocation(v,sizeof(v)-1)==expected)
int main(void){
 C("/usr/bin/system_sleep_wakeup\0",1);C("/bin/sh\0/usr/bin/system_sleep_wakeup\0",1);
 C("/bin/ash\0-e\0/usr/bin/system_sleep_wakeup\0",1);C("busybox\0sh\0/userdisk/app/power-original.sh\0",1);
 C("cat\0/usr/bin/system_sleep_wakeup\0",0);C("stat\0/userdisk/app/power-original.sh\0",0);
 C("sha256sum\0/usr/bin/system_sleep_wakeup\0",0);C("grep\0system_sleep_wakeup\0file\0",0);
 C("/bin/sh\0-c\0/usr/bin/system_sleep_wakeup\0",1);C("/bin/sh\0script.sh\0/usr/bin/system_sleep_wakeup\0",0);
 C("/bin/sh\0system_sleep_wakeup --flag",1);return 0;}
'''
with tempfile.TemporaryDirectory(prefix='sleep-match-',dir='/tmp') as d:
 p=Path(d);(p/'test.c').write_text(source)
 subprocess.run(['gcc','-Wall','-Wextra','-Werror','-I',str(r),str(p/'test.c'),'-o',str(p/'test')],check=True)
 subprocess.run([str(p/'test')],check=True)
print('PASS actual sleep invocation blocked; read-only script inspection no longer falsely blocks; shell command strings remain conservative')

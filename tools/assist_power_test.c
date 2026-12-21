/* Assist sidecar integration tests, no device/network/system mounts. Core
 * lifecycle/fault coverage runs separately via tools/power_test.py. */
#define main assist_application_main
#include "assist_device.c"
#undef main
#include <assert.h>
int main(void){
 char basepath[]="/tmp/assist-shared-test-XXXXXX";assert(mkdtemp(basepath));
 char dir[PATH_MAX];snprintf(dir,sizeof dir,"%s/assist",basepath);assert(setup(dir));
 born=procstart(getpid());assert(born);assert(power_paths());
 char expected[PATH_MAX];snprintf(expected,sizeof expected,"%s/power",basepath);assert(!strcmp(shared_power_root,expected));
 snprintf(expected,sizeof expected,"%s/assist/awake-helper",basepath);assert(!strcmp(shared_power_helper,expected));
 assert(!power_install());char text[128];assert(readtext("power.status",text,sizeof text)&&!strcmp(text,"not-protected\n"));
 power_cleanup(1);assert(readtext("power.status",text,sizeof text)&&!strcmp(text,"not-protected\n"));
 /* A real ELF sidecar tests fexecve and exact acquire/renew/release argv. */
 const char *stub="#include <stdio.h>\n#include <string.h>\nint main(int n,char**v){if(n<5)return 3;FILE*f=fopen(\"/tmp/assist-sidecar-argv.log\",\"a\");if(!f)return 4;fprintf(f,\"%s %d %s\\n\",v[1],n,v[2]);fclose(f);return 0;}\n";
 char src[PATH_MAX],cmd[PATH_MAX*2+128];snprintf(src,sizeof src,"%s/stub.c",basepath);
 FILE *f=fopen(src,"w");assert(f);assert(fputs(stub,f)>=0);fclose(f);
 snprintf(cmd,sizeof cmd,"gcc -static -Os -o '%s' '%s'",shared_power_helper,src);assert(!system(cmd));assert(!chmod(shared_power_helper,0700));
 assert(power_install()&&shared_power_acquired);shared_power_last=0;assert(power_refresh());power_cleanup(1);assert(!shared_power_acquired);
 f=fopen("/tmp/assist-sidecar-argv.log","r");assert(f);char rows[2048];size_t nr=fread(rows,1,sizeof rows-1,f);rows[nr]=0;fclose(f);assert(strstr(rows,"assist-acquire 6 ")&&strstr(rows,"assist-renew 6 ")&&strstr(rows,"assist-release 5 "));
 unlink("/tmp/assist-sidecar-argv.log");unlink(shared_power_helper);unlink(src);
 /* New core must inspect, never revoke a legacy active mount/lease. */
 char lease[128];snprintf(lease,sizeof lease,"PAP1 %ld %llu %lld\n",(long)getpid(),born,nowsec()+60);
 assert(atomictext("power.lease",lease));assert(!cleanup_complete());unlinkat(rootfd,"power.lease",0);assert(cleanup_complete());
 assert(atomictext("power.mount","malformed foreign metadata\n"));assert(!cleanup_complete());unlinkat(rootfd,"power.mount",0);
 unlinkat(rootfd,"power.status",0);close(rootfd);rmdir(dir);rmdir(basepath);
 puts("PASS assist shared power: canonical sidecar/root, explicit missing-helper failure, legacy owner preservation");return 0;
}

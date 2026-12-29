/* Local-only filesystem remapping; execs a real mock CLI, never a device.
 * cc -std=c11 -O2 -Wall -Wextra -Werror tests/internal-debug-power117.c -ldl -o /tmp/debug-power117 && /tmp/debug-power117
 */
#define INTERNAL_DEBUG_POWER_EXTERNAL_TEST
#define main controller_main
#include "../tools/internal_debug_device.c"
#undef main
#include <assert.h>
static char fixture[PATH_MAX],program[PATH_MAX];
static const char *appbase="/userdisk/miniapp/data/mini_app/pkg/8001910000000099";
static const char *map_path(const char *p,char *b) {
 size_t n=strlen(appbase);
 if(!strncmp(p,appbase,n)&&(p[n]=='/'||!p[n])) {
  assert(strlen(fixture)+strlen(p+n)<PATH_MAX);strcpy(b,fixture);strcat(b,p+n);return b;
 }
 return p;
}
static char *test_realpath(const char *p,char *b) {
 char mapped[PATH_MAX],real[PATH_MAX];if(!realpath(map_path(p,mapped),real))return NULL;
 size_t n=strlen(fixture);if(!strncmp(real,fixture,n)) {
  assert(strlen(appbase)+strlen(real+n)<PATH_MAX);strcpy(b,appbase);strcat(b,real+n);
 }else strcpy(b,real);
 return b;
}
/* Sandbox / and /root are 0777: fixture-only checking starts at mkdtemp. */
static int test_safe_dir(const char *p,int priv){
 char b[PATH_MAX];const char *mapped=map_path(p,b);struct stat s;
 if(strncmp(mapped,fixture,strlen(fixture))||lstat(mapped,&s)||!S_ISDIR(s.st_mode)||s.st_uid||(s.st_mode&022)||(priv&&(s.st_mode&077)))return -1;
 return open(mapped,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
}
static int test_open(const char *p,int flags){char b[PATH_MAX];return open(map_path(p,b),flags);}
static int test_lstat(const char *p,struct stat *s){char b[PATH_MAX];int r=lstat(map_path(p,b),s);if(!r&&strstr(p,"/assets/awake-helper")&&S_ISREG(s->st_mode))s->st_uid=0;return r;}
static int test_execve(const char *p,char *const a[],char *const e[]){char b[PATH_MAX];const char*mapped=map_path(p,b);char*args[8];int i=0;for(;a[i]&&i<7;i++)args[i]=i?a[i]:(char*)mapped;args[i]=NULL;return execve(mapped,args,e);}
static int test_fstat(int fd,struct stat*s){int r=fstat(fd,s);struct stat helper;char p[PATH_MAX];snprintf(p,sizeof p,"%s/data/assets/awake-helper",fixture);if(!r&&!stat(p,&helper)&&s->st_dev==helper.st_dev&&s->st_ino==helper.st_ino)s->st_uid=0;return r;}
static int test_fstatat(int d,const char *p,struct stat*s,int flags){int r=fstatat(d,p,s,flags);if(!r&&!strcmp(p,"awake-helper"))s->st_uid=0;return r;}
#define fstat test_fstat
#define fstatat test_fstatat
#define realpath test_realpath
#define safe_dir test_safe_dir
#define open test_open
#define lstat test_lstat
#define execve test_execve
#include "../tools/internal_debug_power.h"
#undef fstat
#undef fstatat
#undef realpath
#undef safe_dir
#undef open
#undef lstat
#undef execve
static void path(char *b,const char *suffix){assert(strlen(fixture)+strlen(suffix)<PATH_MAX);strcpy(b,fixture);strcat(b,suffix);}
static void put(const char *suffix,const char *text) {
 char p[PATH_MAX];path(p,suffix);FILE *f=fopen(p,"w");assert(f);assert(fputs(text,f)>=0);assert(!fclose(f));
}
static int mock(int argc,char **argv) {
 /* args and minimal environment are checked in the executed child. */
 assert(argc==(!strcmp(argv[1],"assist-release")?5:6));
 assert(!strcmp(argv[2],"/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data/power"));
 assert(strtol(argv[3],NULL,10)==getppid());assert(strtoull(argv[4],NULL,10)==ticks(getppid()));
 if(argc==6)assert(!strcmp(argv[5],"90"));
 extern char **environ;assert(environ[0]&&!environ[1]);assert(!strcmp(environ[0],"PATH=/usr/sbin:/usr/bin:/sbin:/bin"));
 char exe[PATH_MAX];assert(realpath(argv[0],exe));char *slash=strrchr(exe,'/');assert(slash);*slash=0;
 slash=strrchr(exe,'/');assert(slash);*slash=0;
 slash=strrchr(exe,'/');assert(slash);*slash=0;strcpy(fixture,exe);
 char p[PATH_MAX],mode[64];path(p,"/mode");FILE *f=fopen(p,"r");assert(f);assert(fgets(mode,sizeof mode,f));fclose(f);
 path(p,"/calls");f=fopen(p,"a");assert(f);fprintf(f,"%s\n",argv[1]);fclose(f);
 if(!strcmp(argv[1],"assist-release")&&!strcmp(mode,"busy")){puts("{\"ok\":true,\"protected\":true,\"assist\":true}");return 0;}
 if(!strcmp(mode,"busy")){puts("{\"ok\":false,\"protected\":true,\"assist\":true,\"reason\":\"another-assist-owner\"}");return 6;}
 if(!strcmp(mode,"user")){puts("{\"ok\":true,\"protected\":true,\"assist\":false,\"user\":true}");return 0;}
 if(!strcmp(mode,"malformed")){puts("{\"ok\":true,\"protected\":true,\"assist\":true} trailing");return 0;}
 if(!strcmp(mode,"hang")){for(;;)pause();}
 if(!strcmp(mode,"release-fail")){puts("{\"ok\":false,\"protected\":true,\"assist\":true}");return 6;}
 printf("{\"ok\":true,\"protected\":true,\"assist\":%s,\"user\":true}\n",!strcmp(argv[1],"assist-release")?"false":"true");return 0;
}
static int calls(void){char p[PATH_MAX];path(p,"/calls");FILE *f=fopen(p,"r");if(!f)return 0;int n=0,c;while((c=fgetc(f))!=EOF)if(c=='\n')n++;fclose(f);return n;}
int main(int argc,char **argv) {
 if(argc>1)return mock(argc,argv);
 assert(!json_init());assert(realpath(argv[0],program));
 strcpy(fixture,"/root/debug-power117-XXXXXX");assert(mkdtemp(fixture));
 char p[PATH_MAX];path(p,"/data");assert(!mkdir(p,0700));path(p,"/data/assets");assert(!mkdir(p,0700));
 path(p,"/data/internal-debug");assert(!mkdir(p,0700));dirfd_=open(p,O_RDONLY|O_DIRECTORY|O_CLOEXEC);assert(dirfd_>=0);
 snprintf(rootdir,sizeof rootdir,"%s/data/internal-debug",appbase);
 path(p,"/data/assets/awake-helper");assert(!link(program,p));assert(!chown(p,0,0));
 put("/mode","ok");assert(debug_power_acquire());assert(debug_power_owned);assert(calls()==1);
 assert(debug_power_acquire());assert(debug_power_refresh());assert(calls()==1);
 debug_power_last=now()-10;assert(debug_power_refresh());assert(calls()==2);
 put("/mode","release-fail");assert(!debug_power_release());assert(debug_power_owned);
 put("/mode","ok");assert(debug_power_release());assert(!debug_power_owned);int n=calls();assert(debug_power_release());assert(calls()==n);
 put("/mode","busy");assert(!debug_power_acquire());assert(!debug_power_owned);n=calls();assert(debug_power_release());assert(calls()==n+1);assert(!debug_power_attempted);
 put("/mode","user");assert(!debug_power_acquire());assert(!debug_power_owned);assert(debug_power_release());
 put("/mode","malformed");assert(!debug_power_acquire());assert(debug_power_attempted);assert(!debug_power_release());put("/mode","ok");assert(debug_power_release());
 assert(!debug_power_json("{\"ok\":true,\"ok\":false,\"protected\":true,\"assist\":true}",0));
 assert(!debug_power_json("{\"ok\":\"true\",\"protected\":true,\"assist\":true}",0));
 assert(!debug_power_json("{\"ok\":true,\"protected\":false,\"assist\":true}",0));
 assert(debug_power_json("{\"ok\":true,\"protected\":false,\"assist\":false}",1));
 put("/mode","ok");assert(debug_power_acquire());debug_power_last=now()-10;
 put("/mode","user");assert(!debug_power_refresh());assert(debug_power_owned);
 put("/mode","ok");assert(debug_power_release());
 put("/mode","hang");long long start=now();assert(!debug_power_acquire());assert(now()-start<=5);assert(!debug_power_owned);put("/mode","ok");assert(debug_power_release());
 char app[PATH_MAX];assert(!debug_power_app("/tmp/data/internal-debug",app,sizeof app));
 assert(!debug_power_app("/userdisk/miniapp/data/mini_app/pkg/80019100000000990/data/internal-debug",app,sizeof app));
 path(p,"/data/power");assert(!chmod(p,0755));assert(!debug_power_paths());assert(!chmod(p,0700));
 assert(!rmdir(p));assert(!symlink("internal-debug",p));assert(!debug_power_paths());assert(!unlink(p));
 path(p,"/data/assets/awake-helper");assert(!unlink(p));assert(!symlink(program,p));assert(!debug_power_paths());assert(!unlink(p));
 const char *files[]={"/mode","/calls","/data/internal-debug/power.status","/data/internal-debug/power.result"};
 for(size_t i=0;i<sizeof files/sizeof files[0];i++){path(p,files[i]);assert(!unlink(p));}
 close(dirfd_);path(p,"/data/internal-debug");assert(!rmdir(p));path(p,"/data/assets");assert(!rmdir(p));path(p,"/data");assert(!rmdir(p));assert(!rmdir(fixture));
 puts("PASS internal debug power: real mock CLI argv, owner conflict, user intent, strict JSON, renew cadence, bounded timeout, release retry, safe roots/symlinks");return 0;
}

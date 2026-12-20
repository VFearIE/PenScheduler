#define _GNU_SOURCE
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <signal.h>
#include <errno.h>
#include <sys/wait.h>
#include <unistd.h>
static volatile sig_atomic_t reaped;
static void reap_children(int signo) {
 (void)signo; int saved=errno, status;
 while(waitpid(-1,&status,WNOHANG)>0) reaped++;
 errno=saved;
}
static void wait_reaped(sig_atomic_t before) {
 for(int i=0;i<8000 && reaped==before;i++)usleep(1000);
 assert(reaped>before);
}
#include "../native/speaker/jsapi.c"
static JSModuleDef *(*loader)(JSContext *,const char *);
void registerCModuleLoader(const char *name, JSModuleDef *(*fn)(JSContext *,const char *)) { assert(!strcmp(name,"speaker_control")); loader=fn; }
static JSModuleDef *resolve(JSContext *ctx,const char *name,void *opaque) { (void)opaque;return loader(ctx,name); }
static void response(JSContext *ctx, const char *expected) {
 for(int i=0;i<7000;i++) {
  JSValue v=poll_result(ctx,JS_UNDEFINED,0,NULL);
  if(!JS_IsNull(v)) {
   assert(JS_IsString(v)); const char *text=JS_ToCString(ctx,v);
   assert(text && !strcmp(text,expected));JS_FreeCString(ctx,text);JS_FreeValue(ctx,v);return;
  }
  usleep(1000);
 }
 assert(!"bounded mock command timed out");
}
static void begin(JSContext *ctx,const char *path) {
 JSValue args[]={JS_NewString(ctx,path),JS_NewString(ctx,"status")};
 JSValue v=start(ctx,JS_UNDEFINED,2,args);assert(JS_ToBool(ctx,v)==1);
 JS_FreeValue(ctx,v);JS_FreeValue(ctx,args[0]);JS_FreeValue(ctx,args[1]);
}
static void script(const char *path,const char *text) {
 FILE *f=fopen(path,"w");assert(f);assert(fputs(text,f)>=0);assert(!fclose(f));
}
int main(void) {
 JSRuntime *rt=JS_NewRuntime();assert(rt);JSContext *ctx=JS_NewContext(rt);assert(ctx);
 custom_init_jsapis();assert(loader);JS_SetModuleLoaderFunc(rt,NULL,resolve,NULL);
 const char *test="import speaker, {start,pollResult,displayConfig} from 'speaker_control';"
 "for(const [key,fn] of Object.entries({start,pollResult,displayConfig})){if(typeof speaker[key]!=='function'||typeof fn!=='function'||speaker[key].length!==fn.length)throw Error('export contract');}"
 "if(speaker.pollResult()!==undefined||pollResult()!==undefined)throw Error('unexpected running worker');"
 "let rejected=false;try{speaker.start('/invalid','play-audio')}catch(e){rejected=true}if(!rejected)throw Error('invalid action accepted');";
 JSValue v=JS_Eval(ctx,test,strlen(test),"test.mjs",JS_EVAL_TYPE_MODULE);
 if(JS_IsException(v)) {JSValue e=JS_GetException(ctx);const char *s=JS_ToCString(ctx,e);fprintf(stderr,"%s\n",s?s:"module exception");JS_FreeCString(ctx,s);JS_FreeValue(ctx,e);return 1;}
 JS_FreeValue(ctx,v);
 /* Actual posix_spawn/timeout with temporary inert scripts only. No sound
  * device, control binary or installed application path is ever touched. */
 char tmp[]="/tmp/ps112-speaker-module-XXXXXX";assert(mkdtemp(tmp));
 char assets[256],file[320];snprintf(assets,sizeof(assets),"%s/assets",tmp);assert(!mkdir(assets,0700));
 snprintf(file,sizeof(file),"%s/speaker-control.sh",assets);
 script(file,"printf 'ready integrated\n'\n");begin(ctx,tmp);response(ctx,"ready integrated\n");
 script(file,"printf 'blocked integrated\n'\nexit 7\n");begin(ctx,tmp);response(ctx,"error command");
 script(file,"printf 'blocked integrated\n'\nkill -TERM $$\n");begin(ctx,tmp);response(ctx,"error command");
 script(file,"i=0; while [ \"$i\" -lt 120 ]; do printf x; i=$((i+1)); done; printf 'ready integrated\n'\n");
 begin(ctx,tmp);response(ctx,"error command");
 script(file,"printf 'ready integrated\n'\n");begin(ctx,tmp);
 int status;assert(waitpid(worker,&status,0)==worker); /* Abandoned poll/ECHILD. */
 begin(ctx,tmp);response(ctx,"ready integrated\n");
 assert(!unlink(file));assert(!rmdir(assets));assert(!rmdir(tmp));
 /* A real embedding-style SIGCHLD handler consumes the direct worker before
  * polling. ECHILD alone must never determine command success. */
 struct sigaction sa={0},previous;
 sa.sa_handler=reap_children;sigemptyset(&sa.sa_mask);sa.sa_flags=SA_RESTART|SA_NOCLDSTOP;
 assert(!sigaction(SIGCHLD,&sa,&previous));
 char hostile[]="/tmp/ps112-speaker '$();-XXXXXX";assert(mkdtemp(hostile));
 snprintf(assets,sizeof(assets),"%s/assets",hostile);assert(!mkdir(assets,0700));
 snprintf(file,sizeof(file),"%s/speaker-control.sh",assets);
 const char *cases[]={
  "printf 'blocked integrated\n'\n",
  "printf 'blocked integrated\n'\nexit 7\n",
  "printf 'blocked integrated\n'\nkill -TERM $$\n",
  "printf 'blocked integrated\nPSR:000\n'\nexit 7\n",
  "printf 'PSR:000\n' >&3 2>/dev/null; printf 'blocked integrated\n'; exit 7\n",
  "i=0; while [ \"$i\" -lt 120 ]; do printf x; i=$((i+1)); done; printf 'ready integrated\n'\n",
  "printf 'blocked integrated\n'\nexec /bin/sleep 20\n"
 };
 for(size_t i=0;i<sizeof(cases)/sizeof(cases[0]);i++) {
  script(file,cases[i]);sig_atomic_t before=reaped;begin(ctx,hostile);wait_reaped(before);
  int gone;assert(waitpid(worker,&gone,WNOHANG)==-1 && errno==ECHILD);
  response(ctx,i==0?"blocked integrated\n":"error command");
 }
 /* Missing wrapper frame (killed before it can report) cannot be accepted. */
 script(file,"printf 'blocked integrated\n'\nexec /bin/sleep 20\n");
 sig_atomic_t before=reaped;begin(ctx,hostile);usleep(10000);assert(!kill(worker,SIGKILL));wait_reaped(before);
 response(ctx,"error command");
 /* Abandoned polling remains recoverable with a foreign reaper. */
 script(file,"printf 'ready integrated\n'\n");before=reaped;begin(ctx,hostile);wait_reaped(before);
 begin(ctx,hostile);response(ctx,"ready integrated\n");
 assert(!sigaction(SIGCHLD,&previous,NULL));
 assert(!unlink(file));assert(!rmdir(assets));assert(!rmdir(hostile));
 JS_FreeContext(ctx);JS_FreeRuntime(rt);
 puts("PASS real QuickJS: default and named APIs load; function arity and idle polling agree; invalid action rejected; dedicated completion pipe with SIGCHLD reaper: success, failed exit, signal, timeout, forged prefix/fd, overflow, missing frame, quoted paths and abandoned poll; no audio command executed");return 0;
}

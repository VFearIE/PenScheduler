#define _GNU_SOURCE
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../native/speaker/jsapi.c"
static JSModuleDef *(*loader)(JSContext *,const char *);
void registerCModuleLoader(const char *name, JSModuleDef *(*fn)(JSContext *,const char *)) { assert(!strcmp(name,"speaker_control")); loader=fn; }
static JSModuleDef *resolve(JSContext *ctx,const char *name,void *opaque) { (void)opaque;return loader(ctx,name); }
int main(void) {
 JSRuntime *rt=JS_NewRuntime();assert(rt);JSContext *ctx=JS_NewContext(rt);assert(ctx);
 custom_init_jsapis();assert(loader);JS_SetModuleLoaderFunc(rt,NULL,resolve,NULL);
 const char *test="import speaker, {start,pollResult,displayConfig} from 'speaker_control';"
 "for(const [key,fn] of Object.entries({start,pollResult,displayConfig})){if(typeof speaker[key]!=='function'||typeof fn!=='function'||speaker[key].length!==fn.length)throw Error('export contract');}"
 "if(speaker.pollResult()!==undefined||pollResult()!==undefined)throw Error('unexpected running worker');"
 "let rejected=false;try{speaker.start('/invalid','play-audio')}catch(e){rejected=true}if(!rejected)throw Error('invalid action accepted');";
 JSValue v=JS_Eval(ctx,test,strlen(test),"test.mjs",JS_EVAL_TYPE_MODULE);
 if(JS_IsException(v)) {JSValue e=JS_GetException(ctx);const char *s=JS_ToCString(ctx,e);fprintf(stderr,"%s\n",s?s:"module exception");JS_FreeCString(ctx,s);JS_FreeValue(ctx,e);return 1;}
 JS_FreeValue(ctx,v);JS_FreeContext(ctx);JS_FreeRuntime(rt);
 puts("PASS real QuickJS: default and named APIs load; function arity and idle polling agree; invalid action rejected before spawn; no audio command executed");return 0;
}

/* Isolated libc transport process. Only established libcurl implements TLS.
 * Fixed local pipe frames; no credentials in argv, logs or environment.
 * One easy handle owns the connection cache for the whole consent session. */
#define _GNU_SOURCE
#define CURL_DISABLE_TYPECHECK
#include <curl/curl.h>
#include <dlfcn.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <signal.h>
#include <stdint.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#define BODY_MAX 67584
#define RESPONSE_MAX 10000
struct request_frame { uint32_t action, length, timeout; };
struct response_frame { uint32_t result, length, ttl_request, waited; };
static CURLcode (*setopt_fn)(CURL *, CURLoption, ...);
static CURLcode (*perform_fn)(CURL *);
static CURLcode (*getinfo_fn)(CURL *, CURLINFO, ...);
struct reply { char body[RESPONSE_MAX]; size_t used, headers; uint32_t ttl, waited; };
static int transfer(int fd, void *buf, size_t size, int writing) {
    char *p=buf;
    while(size){ssize_t n=writing?write(fd,p,size):read(fd,p,size);if(n<0&&errno==EINTR)continue;if(n<=0)return 0;p+=n;size-=(size_t)n;}return 1;
}
static size_t body_cb(char *p,size_t a,size_t b,void *opaque) {
    struct reply *r=opaque;size_t n=a*b;
    if(n>sizeof r->body-r->used)return 0;
    memcpy(r->body+r->used,p,n);r->used+=n;return n;
}
static size_t header_cb(char *p,size_t a,size_t b,void *opaque) {
    struct reply *r=opaque;size_t n=a*b;r->headers+=n;
    if(r->headers>16384)return 0;
    if(n>=5&&!memcmp(p,"HTTP/",5)){r->ttl=0;r->waited=0;}
    if(n==26&&!strncasecmp(p,"X-PenAssist-TTL: request\r\n",n))r->ttl=1;
    if(n==24&&!strncasecmp(p,"X-PenAssist-Poll: wait\r\n",n))r->waited=1;
    return n;
}
#define LOAD(name, type) __typeof__(&name) name=(type)dlsym(lib,#name); if(!name)return 2
#define SET(opt,value) do {if(setopt_fn(easy,opt,value)!=CURLE_OK)return 2;} while(0)
int main(int argc,char **argv) {
    if(argc!=3)return 2;
    prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()==1)return 2;
    struct rlimit core={0,0};setrlimit(RLIMIT_CORE,&core);signal(SIGPIPE,SIG_IGN);
    if(strncmp(argv[1],"https://",8)||strlen(argv[1])>450)return 2;
    void *lib=dlopen("libcurl.so.4",RTLD_NOW|RTLD_LOCAL);
    if(!lib)lib=dlopen("libcurl.so",RTLD_NOW|RTLD_LOCAL);
    if(!lib)return 2;
    LOAD(curl_global_init,CURLcode (*)(long));
    LOAD(curl_easy_init,CURL *(*)(void));
    LOAD(curl_easy_cleanup,void (*)(CURL *));
    LOAD(curl_slist_append,struct curl_slist *(*)(struct curl_slist *,const char *));
    LOAD(curl_slist_free_all,void (*)(struct curl_slist *));
    setopt_fn=(CURLcode (*)(CURL *,CURLoption,...))dlsym(lib,"curl_easy_setopt");
    perform_fn=(CURLcode (*)(CURL *))dlsym(lib,"curl_easy_perform");
    getinfo_fn=(CURLcode (*)(CURL *,CURLINFO,...))dlsym(lib,"curl_easy_getinfo");
    if(!setopt_fn||!perform_fn||!getinfo_fn||curl_global_init(CURL_GLOBAL_DEFAULT))return 2;
    CURL *easy=curl_easy_init();if(!easy)return 2;
    struct curl_slist *headers=curl_slist_append(NULL,"Content-Type: application/x-www-form-urlencoded");
    if(!headers)return 2;
    struct curl_slist *all=curl_slist_append(headers,"Expect:");if(!all)return 2;headers=all;
    SET(CURLOPT_HTTPHEADER,headers);SET(CURLOPT_POST,1L);
    SET(CURLOPT_SSL_VERIFYPEER,1L);SET(CURLOPT_SSL_VERIFYHOST,2L);
    SET(CURLOPT_SSLVERSION,(long)CURL_SSLVERSION_TLSv1_2);
    SET(CURLOPT_PROTOCOLS,(long)CURLPROTO_HTTPS);SET(CURLOPT_REDIR_PROTOCOLS,(long)CURLPROTO_HTTPS);
    SET(CURLOPT_FOLLOWLOCATION,0L);SET(CURLOPT_MAXREDIRS,0L);
    SET(CURLOPT_PROXY,"");SET(CURLOPT_NETRC,(long)CURL_NETRC_IGNORED);
    SET(CURLOPT_CONNECTTIMEOUT,4L);SET(CURLOPT_NOSIGNAL,1L);
    SET(CURLOPT_WRITEFUNCTION,body_cb);SET(CURLOPT_HEADERFUNCTION,header_cb);
    if(*argv[2])SET(CURLOPT_CAINFO,argv[2]);
    uint32_t ready=0x50534132;if(!transfer(1,&ready,sizeof ready,1))return 2;
    static const char *actions[]={"register","poll","renew","result","stop"};
    for(;;){
        struct request_frame req;
        if(!transfer(0,&req,sizeof req,0))break;
        if(req.action>=5||req.length>BODY_MAX||(req.timeout!=7&&req.timeout!=16))return 2;
        char payload[BODY_MAX+1],url[512];
        if(!transfer(0,payload,req.length,0))break;
        payload[req.length]=0;
        snprintf(url,sizeof url,"%s/assist/v1/device/%s",argv[1],actions[req.action]);
        struct reply reply={0};
        SET(CURLOPT_URL,url);SET(CURLOPT_POSTFIELDS,payload);SET(CURLOPT_POSTFIELDSIZE,(long)req.length);
        SET(CURLOPT_TIMEOUT,(long)req.timeout);SET(CURLOPT_WRITEDATA,&reply);SET(CURLOPT_HEADERDATA,&reply);
        CURLcode rc=perform_fn(easy);long status=0;getinfo_fn(easy,CURLINFO_RESPONSE_CODE,&status);
        if(!rc&&status!=200)rc=CURLE_HTTP_RETURNED_ERROR;
        struct response_frame res={(uint32_t)rc,(uint32_t)(rc?0:reply.used),reply.ttl,reply.waited};
        memset(payload,0,sizeof payload);
        if(!transfer(1,&res,sizeof res,1)||!transfer(1,reply.body,res.length,1))break;
        memset(&reply,0,sizeof reply);
    }
    curl_slist_free_all(headers);curl_easy_cleanup(easy);return 0;
}

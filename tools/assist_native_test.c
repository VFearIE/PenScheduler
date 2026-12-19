/* Unit-level local deadline/FD invariant checks; no device/network access. */
#define main assist_application_main
#include "assist_device.c"
#undef main
#include <assert.h>
int main(void) {
    char hex[OUTMAX*2+1];int truncated=0;
    endtime=nowsec();
    assert(execute("printf MUST_NOT_EXECUTE",8,hex,&truncated)==124);
    assert(hex[0]==0 && command_pid==0);
    endtime=nowsec()+3;
    assert(execute("printf native-check; exit 9",1,hex,&truncated)==9);
    assert(!strcmp(hex,"6e61746976652d636865636b"));
    assert(!truncated && command_pid==0);
    strcpy(sid,"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    strcpy(secret,"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    sequence=1;request_at=nowsec()-10;
    char response[512],cid[65],script[CMDMAX+1];int seconds;
    snprintf(response,sizeof response,"PSA1\n1\n%s\n%s\n012345\n1\npaired\n-\n0\n-\n",sid,secret);
    assert(!parse(response,0,cid,script,&seconds));
    puts("PASS native deadline: never execute expired command; normal exit/output");
    return 0;
}

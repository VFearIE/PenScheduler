#ifndef PS_SLEEP_PROCESS_H
#define PS_SLEEP_PROCESS_H
#include <string.h>
static int sleep_program(const char *s){const char *b=strrchr(s,'/');b=b?b+1:s;return !strcmp(b,"system_sleep_wakeup")||!strcmp(b,"power-original.sh");}
/* argv positions distinguish execution from read-only tools inspecting a script.
 * A shell command string remains conservative: never infer it is safe to race. */
static int sleep_invocation(const char *buf,size_t n){
 if(!n)return 0;
 if(buf[n-1]!=0)return 1;
 const char *a[12];size_t count=0,i=0;
 while(i<n&&count<12){a[count++]=buf+i;i+=strlen(buf+i)+1;}
 if(!count)return 0;
 if(sleep_program(a[0]))return 1;
 const char *b=strrchr(a[0],'/');b=b?b+1:a[0];size_t k=1;
 if(!strcmp(b,"busybox")){if(count<2)return 0;b=a[k++];}
 if(strcmp(b,"sh")&&strcmp(b,"bash")&&strcmp(b,"ash")&&strcmp(b,"dash"))return 0;
 for(;k<count;k++){
  if(!strcmp(a[k],"-c")){return k+1<count&&(strstr(a[k+1],"system_sleep_wakeup")||strstr(a[k+1],"power-original.sh"));}
  if(a[k][0]=='-')continue;
  return sleep_program(a[k]);
 }
 return 0;
}
#endif

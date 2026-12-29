/* Bounded input-event-daemon grammar. No shell evaluation or normalization.
 * Only the independent deep-sleep command is gated; screen/reset stay stock. */
#ifndef PS_POWER_CAPABILITY_H
#define PS_POWER_CAPABILITY_H
#include <stddef.h>
#include <string.h>
#include <stdlib.h>
static char *power_trim(char *s){while(*s==' '||*s=='\t')s++;size_t n=strlen(s);while(n&&(s[n-1]==' '||s[n-1]=='\t'))s[--n]=0;return s;}
static int power_path(const char *s,const char *prefix){
 size_t n=strlen(prefix);if(strncmp(s,prefix,n)||!s[n]||strstr(s,".."))return 0;
 for(;*s;s++)if(!((*s>='a'&&*s<='z')||(*s>='A'&&*s<='Z')||(*s>='0'&&*s<='9')||strchr("/_.-",*s)))return 0;return 1;
}
static int power_number(const char *s,unsigned long *v){if(!*s)return 0;*v=0;for(;*s;s++){if(*s<'0'||*s>'9'||*v>(2147483647UL-(unsigned)(*s-'0'))/10)return 0;*v=*v*10+(unsigned)(*s-'0');}return 1;}
/* Exact command tokens separated by literal semicolons; no quotes, escapes,
 * redirects, expansions, pipelines, compound shell, background or comments. */
static int power_commands(char *s,int mode){
 const char *want[4];int n=0;
 if(mode==1){want[0]="hal-screen down";n=1;}
 if(mode==2){want[0]="len_onoff.sh off";want[1]="hal-screen off";n=2;}
 if(mode==3){want[0]="system_sleep_wakeup";n=1;}
 if(mode==4){want[0]="hal-screen reset";want[1]="system_post_wakeup";n=2;}
 if(mode==5){want[0]="freq_adj high";want[1]="sleep 0.1";want[2]="hal-screen reset";want[3]="system_post_wakeup";n=4;}
 if(mode==6){want[0]="ifconfig wlan0 down";n=1;}
 int i=0;char *p=s;
 while(p){char *next=strchr(p,';');if(next)*next++=0;char *cmd=power_trim(p);
  if(i>=n){if(mode!=2||i!=2||strcmp(cmd,"freq_adj low")||next)return 0;}
  else if(strcmp(cmd,want[i])){if(mode!=3||strcmp(cmd,"/usr/bin/system_sleep_wakeup"))return 0;}
  i++;p=next;
 }
 return i==n||(mode==2&&i==3);
}
static int power_idle_capability(const unsigned char *bytes,size_t n,const char **why){
 *why="capability-config-syntax";
 if(!bytes||!n||n>65536||memchr(bytes,0,n))return 0;
 char *copy=malloc(n+1);if(!copy){*why="capability-memory";return 0;}memcpy(copy,bytes,n);copy[n]=0;
 const char *sections[]={"[Global]","[Keys]","[Switches]","[Idle]","[Extend]","[InputSh]"};
 unsigned seen=0;int section=-1,dim=0,off=0,deep=0,reset=0,listen=0;unsigned long times[3]={0};int ok=1;
 char *p=copy;
 while(p&&ok){char *next=strchr(p,'\n');if(next)*next++=0;if(strlen(p)>1024||strchr(p,'\r')){ok=0;break;}char *line=power_trim(p);p=next;
  if(!*line||*line=='#')continue;
  if(*line=='['){int found=-1;for(int i=0;i<6;i++)if(!strcmp(line,sections[i]))found=i;if(found<0||(seen&(1u<<found))){ok=0;break;}seen|=1u<<found;section=found;continue;}
  char *eq=strchr(line,'=');if(!eq||section<0){ok=0;break;}*eq++=0;char *key=power_trim(line),*value=power_trim(eq);
  if(section==0){
   if(!strcmp(key,"listen")||!strcmp(key,"inputlisten")){ok=power_path(value,"/dev/input/by-path/");listen++;}
   else if(!strcmp(key,"exlisten"))ok=!strcmp(value,"/tmp/.screen_state");else ok=0;
  }else if(section==3){
   *why="capability-idle-chain";
   if(!strcmp(key,"reset")){ok=!reset++&&power_commands(value,4);continue;}
   size_t z=strlen(key);unsigned long seconds;if(z<2||key[z-1]!='s'){ok=0;break;}key[z-1]=0;if(!power_number(key,&seconds)){ok=0;break;}
   char command[1025];strcpy(command,value);
   if(power_commands(command,1)){ok=!dim++;times[0]=seconds;}
   else{strcpy(command,value);if(power_commands(command,2)){ok=!off++;times[1]=seconds;}
    else{strcpy(command,value);if(power_commands(command,3)){ok=!deep++;times[2]=seconds;}else ok=0;}}
  }else if(section==1||section==2){
   *why="capability-input-rule";
   if(section==2&&(!strcmp(key,"KEYPAD_SLIDE:0")||!strcmp(key,"KEYPAD_SLIDE:1")))ok=power_commands(value,5);
   else if(section==2&&!strcmp(key,"RADIO:0"))ok=power_commands(value,6);else ok=0;
  }else if(section==4){ok=!strcmp(key,"gsensor")&&!strcmp(value,"/usr/bin/runGsorChger");}
  else if(section==5){ok=!strcmp(key,"lcdesd")&&!strcmp(value,"/usr/bin/runLcdEsd");}
 }
 if(ok){*why="capability-idle-boundary";ok=(seen&9)==9&&listen>0&&dim==1&&off==1&&deep==1&&reset==1&&times[0]<times[1]&&times[1]<times[2];}
 free(copy);return ok;
}
#endif

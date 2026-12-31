/* Optional read-only target observer: no PCM/control open, ioctl or writes.
 * Prints only the production recorder's normalized player diagnostics. */
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <time.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/ioctl.h>
#include <sound/asound.h>
static int observer_open(const char *p,int flags,...){
 if((flags&O_ACCMODE)!=O_RDONLY||flags&(O_CREAT|O_TRUNC|O_APPEND)||!strncmp(p,"/dev/",5)||!strncmp(p,"/proc/asound",12)){errno=EPERM;return -1;}
 return open(p,flags);
}
static int observer_ioctl(int fd,unsigned long cmd,...){(void)fd;(void)cmd;errno=EPERM;return -1;}
#define open observer_open
#define ioctl observer_ioctl
#include "../native/speaker/recorder.h"
#undef open
#undef ioctl
int main(void){
 struct sd_buf b={0};struct sd_player p={0};sd_add(&b,"{\"observer\":\"readonly-no-audio\"");sd_player_observe(&b,&p);sd_add(&b,"}\n");if(b.failed)return 1;fputs(b.text,stdout);return 0;
}

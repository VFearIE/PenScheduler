#!/usr/bin/env python3
"""Compile and run source-level mock tests for pen_tip_guard.c.

The test links the real C translation unit and replaces only kernel-facing
open/ioctl/read/inotify calls. Filesystem directory enumeration is real, so
node names and symlink/path checks remain exercised by libc.
"""
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[1]
src = repo / "native" / "pen_tip_guard.c"
with tempfile.TemporaryDirectory(prefix="pen-tip-native-") as td:
    t = Path(td)
    harness = t / "mock.c"
    harness.write_text(r'''
#define _GNU_SOURCE
#include <stdarg.h>
#include <stdint.h>
#include <errno.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/ioctl.h>
#include <linux/ioctl.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <linux/input.h>
#include <string.h>
#include <stdlib.h>
#include <stdio.h>
#include <sys/wait.h>
#include <setjmp.h>

static int mock_mode;
static int mock_grabs;
static int mock_releases;
static int mock_reads;
static int mock_read_error;
static int mock_tip_fd = 701, mock_shared_fd = 702;
static int mock_screen_fd = 703;

static int mock_open(const char *path, int flags, ...) {
    if (!strcmp(path, "/tmp/.screen_state")) return mock_screen_fd;
    if (strstr(path, "/event0")) return mock_tip_fd;
    if (strstr(path, "/event1")) return mock_shared_fd;
    if (flags & O_CREAT) return syscall(SYS_openat, AT_FDCWD, path, flags, 0600);
    errno = ENOENT; return -1;
}
static int mock_ioctl(int fd, unsigned long req, ...) {
    va_list ap; va_start(ap, req); void *arg=va_arg(ap, void *); va_end(ap);


    unsigned nr=_IOC_NR(req),size=_IOC_SIZE(req);
    if (nr == _IOC_NR(EVIOCGBIT(0,8)) && size <= 64) {
        unsigned char *bits = arg; memset(bits, 0, size);
        bits[EV_KEY/8] |= 1U << (EV_KEY%8);
        return 0;
    }
    if (nr == _IOC_NR(EVIOCGBIT(EV_KEY,96)) && size >= 96) {
        unsigned char *bits=arg; memset(bits,0,size);
        if (fd==mock_tip_fd) bits[134/8] |= 1U<<(134%8);
        if (fd==mock_shared_fd) { bits[134/8] |= 1U<<(134%8); bits[KEY_POWER/8] |= 1U<<(KEY_POWER%8); }
        return 0;
    }
    if (req == EVIOCGRAB) {
        int val=(int)(intptr_t)arg;
        if (val) { if (mock_mode==2 && fd==mock_shared_fd) { errno=EBUSY; return -1; } mock_grabs++; }
        else mock_releases++;
        return 0;
    }
    if (req == EVIOCSCLOCKID) return 0;
    if (_IOC_NR(req) == _IOC_NR(EVIOCGKEY(16))) { memset(arg,0,size); return 0; }
    errno=EINVAL; fprintf(stderr,"ioctl fd=%d req=%lu\\n",fd,req); return -1;
}
static ssize_t mock_read(int fd, void *buf, size_t n) {
    (void)buf; (void)n; mock_reads++;
    if (fd==mock_screen_fd) { const char *v=mock_mode==1?"screen_on=0\n":"screen_on=1\n"; size_t z=strlen(v); if(n<z)z=n; memcpy(buf,v,z); return z; }
    if (mock_read_error && fd==mock_tip_fd) { errno=EIO; return -1; }
    errno=EAGAIN; return -1;
}
static int mock_inotify_init1(int flags) { (void)flags; return -1; }
static int mock_inotify_add_watch(int fd, const char *path, uint32_t mask) { (void)fd;(void)path;(void)mask;return -1; }

static int spawned, command_bad, child_mode, reaped, killed, required_releases;
static jmp_buf child_jump;
static int mock_lstat(const char *path, struct stat *st) {
 if (strcmp(path,"/usr/bin/hal-screen")) return syscall(SYS_newfstatat,AT_FDCWD,path,st,AT_SYMLINK_NOFOLLOW);
 memset(st,0,sizeof *st);st->st_mode=S_IFREG|0755;st->st_uid=0;
 if(command_bad)st->st_mode|=0020;
 return 0;
}
static pid_t mock_fork(void) {
 if(mock_releases<required_releases){fprintf(stderr,"fork before all releases\n");exit(1);}
 spawned++;return child_mode?0:812;
}
static int mock_execv(const char *path,char *const argv[]) {
 if(strcmp(path,"/usr/bin/hal-screen")||strcmp(argv[0],path)||strcmp(argv[1],"on")||argv[2])exit(1);
 longjmp(child_jump,1);
}
static pid_t mock_waitpid(pid_t p,int *status,int flags) {(void)status;if(flags!=WNOHANG)exit(1);return reaped?p:0;}
static int mock_kill(pid_t p,int sig) {(void)p;if(sig==SIGKILL)killed++;return 0;}
#define lstat mock_lstat
#define fork mock_fork
#define execv mock_execv
#define waitpid mock_waitpid
#define kill mock_kill
#define PEN_TIP_TEST 1
#define INPUT_PATH "/tmp/pen-tip-mock-input"
#define STATE_PATH "/tmp/.screen_state"
#define open mock_open
#define ioctl mock_ioctl
#define read mock_read
#define inotify_init1 mock_inotify_init1
#define inotify_add_watch mock_inotify_add_watch
#define main guard_program_main
#include "GUARD_SOURCE"
#undef lstat
#undef fork
#undef execv
#undef waitpid
#undef kill
#undef main
#undef open
#undef ioctl
#undef read
#undef inotify_init1
#undef inotify_add_watch

static void fail(const char *m) { fprintf(stderr,"FAIL %s\n",m); exit(1); }
static void ok(int x,const char *m) { if(!x)fail(m); }
int main(void) {
    mkdir("/tmp/pen-tip-mock-input",0700);
    int f=syscall(SYS_openat,AT_FDCWD,"/tmp/pen-tip-mock-input/event0",O_CREAT|O_WRONLY,0600); close(f);
    f=syscall(SYS_openat,AT_FDCWD,"/tmp/pen-tip-mock-input/event1",O_CREAT|O_WRONLY,0600); close(f);
    struct ctx s; memset(&s,0,sizeof s); s.ino=-1;s.screen_watch=10;s.input_watch=11;
    union {struct inotify_event align;char b[128];} change;memset(&change,0,sizeof change);struct inotify_event *ev=(void*)change.b;
    ev->wd=10;ev->len=32;strcpy(ev->name,"unrelated-log");ok(!relevant_input_event(&s,ev),"unrelated tmp write never rediscovers inputs");
    strcpy(ev->name,".screen_state");ok(!relevant_input_event(&s,ev),"screen change only updates state, not node discovery");
    ev->wd=11;strcpy(ev->name,"event12");ok(relevant_input_event(&s,ev),"input hotplug rediscovers even when protected");strcpy(ev->name,"event-bad");ok(!relevant_input_event(&s,ev),"invalid input node ignored");ev->mask=IN_Q_OVERFLOW;ok(relevant_input_event(&s,ev),"overflow forces safe rediscovery");
    ok(discover(&s)==1,"only dedicated tip node discovered");
    ok(s.nn==1 && s.avail,"probe availability");
    mock_mode=1; s.screen=0; ok(grab(&s)==0 && s.protected,"off grabs tip");
    release(&s); ok(!s.protected && mock_releases>0,"release closes protection");
    mock_mode=0; apply(&s,1); ok(!s.protected && s.screen==1,"on releases");
    apply(&s,-1); ok(!s.protected && s.screen==-1,"unknown releases");
    mock_mode=2; discover(&s); ok(s.nn==1,"shared key excluded");
    s.nn=2; s.n[1]=s.n[0]; s.n[1].fd=mock_shared_fd; ok(grab(&s)<0 && !s.protected,"partial grab fails closed"); s.nn=1; release(&s);
    mock_read_error=1; s.nn=1; s.n[0].fd=mock_tip_fd; s.n[0].grab=1; release(&s); ok(mock_releases>0,"read boundary cleanup");
    mock_read_error=0;mock_mode=1;discover(&s);apply(&s,0);
    ok(s.protected && s.n[0].clock_ok,"clock and initial state ready");
    s.n[1]=s.n[0];s.n[1].fd=704;s.nn=2;
    struct tip_event seq[18];memset(seq,0,sizeof seq);
    for(int i=0;i<6;i++){seq[i].node=0;seq[i].order=i;seq[i].e.type=EV_KEY;seq[i].e.code=134;seq[i].e.value=!(i%2);seq[i].e.time.tv_usec=i*100000;}
    required_releases=mock_releases+s.nn;int reads_before=mock_reads;tip_events(&s,seq,6);
    ok(reads_before==mock_reads,"wake releases immediately without draining next input");
    ok(spawned==1&&!s.protected&&!s.n[0].grab&&!s.n[1].grab&&s.wake.bypass&&s.wake_pid==812,"triple releases all before one wake spawn");
    apply(&s,0);ok(!s.protected&&s.wake.bypass,"stale off does not regrab");
    apply(&s,-1);apply(&s,0);ok(!s.protected&&s.wake.bypass,"unknown does not clear bypass");
    tip_events(&s,seq,6);ok(spawned==1,"no recurring wake");
    wake_reap(&s,s.wake_deadline-1);ok(!killed&&s.wake_pid==812,"spawn never blocks event loop");
    wake_reap(&s,s.wake_deadline);ok(killed==1,"bounded wake deadline kills stuck child");
    wake_reap(&s,LLONG_MAX-1);ok(killed==1,"timeout kill is not recurring");
    reaped=1;wake_reap(&s,LLONG_MAX-1);ok(!s.wake_pid,"child reaped without blocking");
    apply(&s,1);apply(&s,0);ok(s.protected&&!s.wake.bypass,"confirmed on resets bypass next off resumes grab");
    required_releases=mock_releases+s.nn;tip_events(&s,seq,6);ok(spawned==2,"second genuine off triple works");
    s.wake_pid=0;command_bad=1;request_wake(&s);ok(spawned==2,"unsafe command mode rejected");
    command_bad=0;child_mode=1;if(!setjmp(child_jump))request_wake(&s);child_mode=0;
    apply(&s,1);apply(&s,0);
    seq[6]=seq[5];seq[6].e.type=EV_SYN;seq[6].e.code=SYN_DROPPED;
    int before=spawned;ok(tip_events(&s,seq,7)<0&&spawned==before,"lost synchronization rejects entire batch before wake");
    s.n[1].clock_ok=0;tip_events(&s,seq,6);ok(spawned==before&&!s.wake.count,"unreliable node never creates false triple");
    release(&s);
    puts("PASS triple release-before-spawn, absolute argv, bypass, second-off, safe command validation, bounded child reap");
    unlink("/tmp/pen-tip-mock-input/event0"); unlink("/tmp/pen-tip-mock-input/event1"); rmdir("/tmp/pen-tip-mock-input");
    puts("PASS pen-tip-native mock ioctl/read/inotify transitions partial-grab cleanup"); return 0;
}
'''.replace('GUARD_SOURCE', str(src)))
    out = t / "mock"
    cc = os.environ.get("CC", "gcc")
    cmd = [cc, "-std=c11", "-O0", "-Wall", "-Wextra", "-Werror", "-I", str(repo), "-o", str(out), str(harness)]
    subprocess.run(cmd, check=True)
    subprocess.run([str(out)], check=True)

    logic = t / "wake-logic"
    subprocess.run([cc, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-o", str(logic), str(repo / "tests" / "pen-tip-wake-logic.c")], check=True)
    subprocess.run([str(logic)], check=True)

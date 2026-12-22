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
    fprintf(stderr,"REQ %lu\n",req);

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
    if (req == EVIOCGKEY(16)) { memset(arg,0,16); return 0; }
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
    struct ctx s; memset(&s,0,sizeof s); s.ino=-1;
    ok(discover(&s)==1,"only dedicated tip node discovered");
    ok(s.nn==1 && s.avail,"probe availability");
    mock_mode=1; s.screen=0; ok(grab(&s)==0 && s.protected,"off grabs tip");
    release(&s); ok(!s.protected && mock_releases>0,"release closes protection");
    mock_mode=0; apply(&s,1); ok(!s.protected && s.screen==1,"on releases");
    apply(&s,-1); ok(!s.protected && s.screen==-1,"unknown releases");
    mock_mode=2; discover(&s); ok(s.nn==1,"shared key excluded");
    s.nn=2; s.n[1]=s.n[0]; s.n[1].fd=mock_shared_fd; ok(grab(&s)<0 && !s.protected,"partial grab fails closed"); s.nn=1; release(&s);
    mock_read_error=1; s.nn=1; s.n[0].fd=mock_tip_fd; s.n[0].grab=1; release(&s); ok(mock_releases>0,"read boundary cleanup");
    unlink("/tmp/pen-tip-mock-input/event0"); unlink("/tmp/pen-tip-mock-input/event1"); rmdir("/tmp/pen-tip-mock-input");
    puts("PASS pen-tip-native mock ioctl/read/inotify transitions partial-grab cleanup"); return 0;
}
'''.replace('GUARD_SOURCE', str(src)))
    out = t / "mock"
    cc = os.environ.get("CC", "gcc")
    cmd = [cc, "-std=c11", "-O0", "-Wall", "-Wextra", "-Werror", "-I", str(repo), "-o", str(out), str(harness)]
    subprocess.run(cmd, check=True)
    subprocess.run([str(out)], check=True)

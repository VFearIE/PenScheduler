/* Included by internal_lan_relay.c. Ptrace fallback for seccomp EINVAL only.
 * No detach: all descendants stay traced; observer death invokes EXITKILL. */
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <elf.h>
#if defined(__x86_64__)
#include <sys/user.h>
#endif
#ifndef __WALL
#define __WALL 0x40000000
#endif
#ifndef PTRACE_O_EXITKILL
#define PTRACE_O_EXITKILL 0x00100000
#endif
#define TRACE_MAX 128
#define NEW_FLAGS (CLONE_NEWNS|CLONE_NEWCGROUP|CLONE_NEWUTS|CLONE_NEWIPC|CLONE_NEWUSER|CLONE_NEWPID|CLONE_NEWNET)
struct trace_task {pid_t pid;int entry,denied,initial;};
struct trace_state {struct trace_task task[TRACE_MAX];pid_t root;int failed,rootdone,status;};
static int trace_denied(unsigned long nr,unsigned long flags){
 if(nr&0x40000000UL)return 1;
 if(nr==SYS_setsid||nr==SYS_setpgid||nr==SYS_unshare||nr==SYS_setns||nr==SYS_ptrace||nr==SYS_bpf||nr==SYS_prctl)return 1;
#ifdef SYS_clone3
 if(nr==SYS_clone3)return 1;
#endif
 return nr==SYS_clone&&(flags&(NEW_FLAGS|CLONE_UNTRACED|CLONE_PARENT));
}
static struct trace_task *trace_add(struct trace_state *s,pid_t pid,int initial,int entry){
 for(int i=0;i<TRACE_MAX;i++)if(s->task[i].pid==pid)return &s->task[i];
 for(int i=0;i<TRACE_MAX;i++)if(!s->task[i].pid){s->task[i]=(struct trace_task){pid,entry,0,initial};return &s->task[i];}
 /* The event child is stopped, but not in our bounded pool: kill immediately. */
 kill(pid,SIGKILL);ptrace(PTRACE_CONT,pid,0,(void*)(long)SIGKILL);s->failed=1;return NULL;
}
static int trace_registers(struct trace_task *t){
#if defined(__aarch64__)
 struct {unsigned long x[31],sp,pc,pstate;} r;
 struct iovec v={&r,sizeof r};
 if(ptrace(PTRACE_GETREGSET,t->pid,(void*)(long)NT_PRSTATUS,&v)||v.iov_len!=sizeof r)return 0;
 /* Reject AArch32/compat state (EL0t is zero in PSTATE.M[4:0]). */
 if(r.pstate&0x1f)return 0;
 if(t->entry){t->denied=trace_denied(r.x[8],r.x[0]);if(t->denied){int skip=-1;struct iovec n={&skip,sizeof skip};if(ptrace(PTRACE_SETREGSET,t->pid,(void*)0x404,&n))return 0;}}
 else if(t->denied){r.x[0]=(unsigned long)-EPERM;v.iov_len=sizeof r;if(ptrace(PTRACE_SETREGSET,t->pid,(void*)(long)NT_PRSTATUS,&v))return 0;t->denied=0;}
#elif defined(__x86_64__)
 struct user_regs_struct r;if(ptrace(PTRACE_GETREGS,t->pid,0,&r))return 0;
 if(r.cs!=0x33)return 0;
 if(t->entry){t->denied=trace_denied(r.orig_rax,r.rdi);if(t->denied){r.orig_rax=(unsigned long)-1;if(ptrace(PTRACE_SETREGS,t->pid,0,&r))return 0;}}
 else if(t->denied){r.rax=(unsigned long)-EPERM;if(ptrace(PTRACE_SETREGS,t->pid,0,&r))return 0;t->denied=0;}
#else
 return 0;
#endif
 t->entry=!t->entry;return 1;
}
static long trace_options(void){return PTRACE_O_EXITKILL|PTRACE_O_TRACESYSGOOD|PTRACE_O_TRACEFORK|PTRACE_O_TRACEVFORK|PTRACE_O_TRACECLONE|PTRACE_O_TRACEEXEC;}
static void trace_tick(struct trace_state *s){
 for(int round=0;round<64&&!s->failed;round++){
  int status;pid_t p=waitpid(-1,&status,__WALL|WNOHANG);
  if(p==0)return;
  if(p<0){if(errno==EINTR)continue;if(errno!=ECHILD)s->failed=1;return;}
  struct trace_task *t=NULL;for(int i=0;i<TRACE_MAX;i++)if(s->task[i].pid==p){t=&s->task[i];break;}
  /* A traced newborn's SIGSTOP can be reported before its parent's event. */
  if(!t&&WIFSTOPPED(status)&&WSTOPSIG(status)==SIGSTOP)t=trace_add(s,p,1,0);
  if(!t){s->failed=1;kill(p,SIGKILL);return;}
  if(WIFEXITED(status)||WIFSIGNALED(status)){if(p==s->root){s->rootdone=1;s->status=status;}t->pid=0;continue;}
  if(!WIFSTOPPED(status)){s->failed=1;return;}
  int sig=WSTOPSIG(status);unsigned event=(unsigned)status>>16;
  if(t->initial){if(sig!=SIGSTOP||ptrace(PTRACE_SETOPTIONS,p,0,(void*)trace_options())){s->failed=1;return;}t->initial=0;sig=0;}
  else if(event==PTRACE_EVENT_FORK||event==PTRACE_EVENT_VFORK||event==PTRACE_EVENT_CLONE){unsigned long child=0;if(ptrace(PTRACE_GETEVENTMSG,p,0,&child)||!child||!trace_add(s,(pid_t)child,1,0)){s->failed=1;return;}sig=0;}
  else if(event==PTRACE_EVENT_EXEC){
   unsigned long old=0;if(ptrace(PTRACE_GETEVENTMSG,p,0,&old)){s->failed=1;return;}
   /* Thread exec changes TID; fail closed instead of losing a traced identity. */
   if(old&&(pid_t)old!=p){s->failed=1;return;}sig=0;
  }
  else if(event){s->failed=1;return;}
  else if(sig==(SIGTRAP|0x80)){if(!trace_registers(t)){s->failed=1;return;}sig=0;}
  if(ptrace(PTRACE_SYSCALL,p,0,(void*)(long)sig)){s->failed=1;return;}
 }
}
static void trace_kill(struct trace_state *s){
 for(int i=0;i<TRACE_MAX;i++)if(s->task[i].pid==s->root){kill(-s->root,SIGKILL);break;}
 for(int i=0;i<TRACE_MAX;i++)if(s->task[i].pid){kill(s->task[i].pid,SIGKILL);ptrace(PTRACE_CONT,s->task[i].pid,0,(void*)(long)SIGKILL);}
 /* Reap every tracee, including event children discovered during cancellation.
  * Bounded drain: if an unkillable kernel task persists, EXITKILL remains set
  * and this observer exits fail-closed rather than hanging the HTTP worker. */
 long long until=ms()+2000;
 for(;;){int status;pid_t p=waitpid(-1,&status,__WALL|WNOHANG);if(p>0){
   if(WIFSTOPPED(status)){unsigned ev=(unsigned)status>>16;if(ev==PTRACE_EVENT_FORK||ev==PTRACE_EVENT_VFORK||ev==PTRACE_EVENT_CLONE){unsigned long c=0;if(!ptrace(PTRACE_GETEVENTMSG,p,0,&c)&&c){kill((pid_t)c,SIGKILL);ptrace(PTRACE_CONT,(pid_t)c,0,(void*)(long)SIGKILL);}}
    kill(p,SIGKILL);ptrace(PTRACE_CONT,p,0,(void*)(long)SIGKILL);
   }else{for(int i=0;i<TRACE_MAX;i++)if(s->task[i].pid==p)s->task[i].pid=0;if(p==s->root&&!s->rootdone){s->rootdone=1;s->status=status;}}
   continue;
  }
  if(p<0&&errno==ECHILD)return;
  if(p<0&&errno!=EINTR){s->failed=1;return;}
  if(ms()>=until){s->failed=1;return;}struct timespec nap={0,1000000};nanosleep(&nap,NULL);
 }
}

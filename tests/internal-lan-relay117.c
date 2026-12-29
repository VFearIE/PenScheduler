/* AF_UNIX socketpair fixture: never bind/listen on a device interface. */
#define main relay_program_main
#include "../tools/internal_lan_relay.c"
#undef main
int main(int argc,char **argv){
 if(argc==2&&!strcmp(argv[1],"ptrace-capability")){
  pid_t p=fork();if(!p){if(ptrace(PTRACE_TRACEME,0,0,0))_exit(77);raise(SIGSTOP);_exit(0);}
  int st;if(waitpid(p,&st,0)!=p)return 1;
  if(WIFEXITED(st)&&WEXITSTATUS(st)==77){puts("SKIP ptrace: nested PRoot TRACEME denied");return 77;}
  if(!WIFSTOPPED(st)||ptrace(PTRACE_SETOPTIONS,p,0,(void*)trace_options())){kill(p,SIGKILL);waitpid(p,NULL,0);return 1;}
  kill(p,SIGKILL);ptrace(PTRACE_CONT,p,0,(void*)(long)SIGKILL);waitpid(p,NULL,0);puts("ptrace capability available");return 0;
 }
 if(argc==2&&!strcmp(argv[1],"probe")){
  /* This probe is exec'd inside the already filtered command child. */
  long nums[]={SYS_setsid,SYS_setpgid,SYS_unshare,SYS_setns,SYS_ptrace,SYS_bpf,SYS_prctl};
  for(size_t i=0;i<sizeof nums/sizeof nums[0];i++){errno=0;if(syscall(nums[i],0,0,0,0,0,0)!=-1||errno!=EPERM)return 91;}
  errno=0;if(syscall(SYS_clone,CLONE_NEWNS,0,0,0,0)!=-1||errno!=EPERM)return 92;
  puts("detach-denied");return 0;
 }
 if(argc<3||argc>4||!directory(argv[1])||!libraries())return 3;
 void *ctx=SSL_CTX_new(TLS_server_method());if(!ctx)return 5;
 SSL_CTX_ctrl(ctx,123,0x0303,NULL);SSL_CTX_ctrl(ctx,44,0,NULL);
 int f[3];const char *names[]={"server.crt","server.key","client-ca.pem"};char path[3][64];
 for(int i=0;i<3;i++){f[i]=securefile(names[i]);if(f[i]<0)return 5;snprintf(path[i],sizeof path[i],"/proc/self/fd/%d",f[i]);}
 if(SSL_CTX_use_certificate_chain_file(ctx,path[0])!=1||SSL_CTX_use_PrivateKey_file(ctx,path[1],1)!=1||SSL_CTX_load_verify_locations(ctx,path[2],NULL)!=1)return 5;
 for(int i=0;i<3;i++)close(f[i]);
 SSL_CTX_set_verify(ctx,3,NULL);signal(SIGPIPE,SIG_IGN);signal(SIGTERM,stopped);master=getpid();
 pid_t workers[2]={0};
 for(int i=2;i<argc;i++){pid_t w=fork();if(!w){for(int k=2;k<argc;k++)if(k!=i)close(atoi(argv[k]));connection(ctx,atoi(argv[i]));}workers[i-2]=w;}
 for(int i=2;i<argc;i++)close(atoi(argv[i]));
 for(;;){int live=0;for(int i=0;i<2;i++)if(workers[i]){if(waitpid(workers[i],NULL,WNOHANG)==workers[i])workers[i]=0;else{live++;if(stop)kill(workers[i],SIGTERM);}}if(!live)break;struct timespec t={0,10000000};nanosleep(&t,NULL);}
 SSL_CTX_free(ctx);return 0;
}

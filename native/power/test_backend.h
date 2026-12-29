/* Compile-time test filesystem and mutation hooks. Never used in production. */
#define PROC "/proc"
#define SYS "/tmp/psawake-unit/sys"
#define STOCK "/tmp/psawake-unit/stock-sleep"
#define INPUT "/tmp/psawake-unit/input-event-daemon"
#define CONFIG "/tmp/psawake-unit/config"
#define HANDLE "/tmp/psawake-unit/handle"
#define RECOVERY "/tmp/psawake-unit/recovery"
#define POWER_TEST_GLOBAL "/tmp/psawake-unit/global.lock"
static int test_mount(const char *,const char *,const char *,unsigned long,const void *);
static int test_umount(const char *,int);
static unsigned long test_mount_id(void);
static void test_proc_state(char *,pid_t);
static int test_signal(pid_t,int);
#define kill test_signal
#define mount test_mount
#define umount2 test_umount

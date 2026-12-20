#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

#include "../vendor/quickjs.h"
extern void registerCModuleLoader(const char *, JSModuleDef *(*)(JSContext *, const char *));

#define ARRAY_SIZE(list) (sizeof(list) / sizeof((list)[0]))

static int result_fd = -1;
static int receipt_fd = -1;
static char receipt[9];
static size_t receipt_used;
static int output_eof, receipt_eof;

/* Reserve descriptors above stdio and the wrapper-only fd 3. This also works
 * when the host initially has closed standard descriptors. */
static int private_pipe(int descriptors[2])
{
    int raw[2];
    if (pipe2(raw, O_CLOEXEC | O_NONBLOCK) < 0) return -1;
    descriptors[0] = fcntl(raw[0], F_DUPFD_CLOEXEC, 10);
    descriptors[1] = fcntl(raw[1], F_DUPFD_CLOEXEC, 10);
    close(raw[0]); close(raw[1]);
    if (descriptors[0] < 0 || descriptors[1] < 0) {
        if (descriptors[0] >= 0) close(descriptors[0]);
        if (descriptors[1] >= 0) close(descriptors[1]);
        return -1;
    }
    return 0;
}
static pid_t worker;
static char result[96];
static size_t used;
static int overflow;

static JSValue start(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    (void)self;
    if (result_fd >= 0) {
        /* The view may abandon polling when it is hidden or times out. Reap
         * that exact child before accepting another command. */
        int status;
        pid_t done = waitpid(worker, &status, WNOHANG);
        if (!done || (done < 0 && errno == EINTR)) return JS_NewBool(ctx, 0);
        close(result_fd); close(receipt_fd);
        result_fd = receipt_fd = -1; worker = 0;
    }
    if (argc != 2 || !JS_IsString(argv[0]) || !JS_IsString(argv[1]))
        return JS_ThrowTypeError(ctx, "invalid speaker command");

    static const char *actions[] = {"status", "disable", "restore"};
    const char *path = JS_ToCString(ctx, argv[0]);
    const char *name = JS_ToCString(ctx, argv[1]);
    const char *action = NULL;
    char script[PATH_MAX];
    for (size_t i = 0; name && i < ARRAY_SIZE(actions); ++i) {
        if (!strcmp(name, actions[i])) {
            action = actions[i];
            break;
        }
    }
    int length = path && path[0] == '/' ? snprintf(script, sizeof(script),
        "%s/assets/speaker-control.sh", path) : -1;
    if (path) JS_FreeCString(ctx, path);
    if (name) JS_FreeCString(ctx, name);
    if (!action || length <= 0 || length >= (int)sizeof(script))
        return JS_ThrowTypeError(ctx, "invalid speaker app workspace");

    int channel[2], completion[2];
    if (private_pipe(channel) < 0)
        return JS_ThrowInternalError(ctx, "无法创建状态管道");

    if (private_pipe(completion) < 0) {
        close(channel[0]); close(channel[1]);
        return JS_ThrowInternalError(ctx, "无法创建退出回执管道");
    }
    posix_spawn_file_actions_t files;
    int setup = posix_spawn_file_actions_init(&files);
    if (!setup) {
        setup = posix_spawn_file_actions_adddup2(&files, channel[1], STDOUT_FILENO);
        if (!setup)
            setup = posix_spawn_file_actions_addopen(&files, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
        if (!setup)
            setup = posix_spawn_file_actions_adddup2(&files, completion[1], 3);
        if (!setup) {
            /* Only this fixed wrapper owns fd 3. The command cannot forge a
             * success frame in its stdout or inherit the receipt descriptor.
             * Paths/actions are positional arguments, never shell source. */
            char *const command[] = {"/bin/sh", "-c",
                "/usr/bin/timeout -k 1 4 /bin/sh \"$1\" \"$2\" 3>&-; "
                "code=$?; printf 'PSR:%03d\\n' \"$code\" >&3; exit \"$code\"",
                "speaker-worker", script, (char *)action, NULL};
            char *const environment[] = {"PATH=/usr/bin:/bin:/usr/sbin:/sbin", NULL};
            setup = posix_spawn(&worker, command[0], &files, NULL, command, environment);
        }
        posix_spawn_file_actions_destroy(&files);
    }
    close(channel[1]);
    close(completion[1]);
    if (setup) {
        close(channel[0]); close(completion[0]);
        return JS_ThrowInternalError(ctx, "无法启动扬声器控制");
    }
    used = 0;
    overflow = 0;
    result_fd = channel[0];
    receipt_fd = completion[0];
    receipt_used = 0; output_eof = receipt_eof = 0;
    return JS_NewBool(ctx, 1);
}

static JSValue poll_result(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    (void)self; (void)argc; (void)argv;
    if (result_fd < 0)
        return JS_UNDEFINED;
    if (!output_eof) {
        char buffer[sizeof(result)];
        ssize_t length = read(result_fd, buffer, sizeof(buffer));
        if (length > 0) {
            if ((size_t)length > sizeof(result) - used) overflow = 1;
            else { memcpy(result + used, buffer, (size_t)length); used += (size_t)length; }
        } else if (!length) output_eof = 1;
        else if (errno != EAGAIN && errno != EINTR) { overflow = 1; output_eof = 1; }
    }
    if (!receipt_eof) {
        char buffer[16];
        ssize_t length = read(receipt_fd, buffer, sizeof(buffer));
        if (length > 0) {
            if ((size_t)length > sizeof(receipt) - receipt_used) overflow = 1;
            else { memcpy(receipt + receipt_used, buffer, (size_t)length); receipt_used += (size_t)length; }
        } else if (!length) receipt_eof = 1;
        else if (errno != EAGAIN && errno != EINTR) { overflow = 1; receipt_eof = 1; }
    }
    if (!output_eof || !receipt_eof) return JS_NULL;
    int status = 0;
    pid_t done = waitpid(worker, &status, WNOHANG);
    int reaped_elsewhere = done < 0 && errno == ECHILD;
    if (!done || (done < 0 && errno == EINTR)) return JS_NULL;
    close(result_fd); close(receipt_fd);
    result_fd = receipt_fd = -1;
    worker = 0;
    /* Falcon may reap our child in its global SIGCHLD handler. ECHILD is
     * not success: require an exact wrapper-only successful completion frame
     * and EOF on both channels. Reject failed exits even with a valid prefix. */
    int exited_ok = reaped_elsewhere ||
        (done > 0 && WIFEXITED(status) && WEXITSTATUS(status) == 0);
    return exited_ok && receipt_used == 8 && !memcmp(receipt, "PSR:000\n", 8) &&
        !overflow && used ? JS_NewStringLen(ctx, result, used) : JS_NewString(ctx, "error command");
}

static JSValue display_config(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    (void)self; (void)argc; (void)argv;
    int fd = open("/etc/miniapp/resources/cfg.json", O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return JS_UNDEFINED;
    char buffer[8192];
    ssize_t length = read(fd, buffer, sizeof(buffer));
    close(fd);
    return length > 0 && length < (ssize_t)sizeof(buffer)
        ? JS_NewStringLen(ctx, buffer, length) : JS_UNDEFINED;
}

static const JSCFunctionListEntry exports[] = {
    JS_CFUNC_DEF("start", 2, start),
    JS_CFUNC_DEF("pollResult", 0, poll_result),
    JS_CFUNC_DEF("displayConfig", 0, display_config),
};

static int init(JSContext *ctx, JSModuleDef *module)
{
    if (JS_SetModuleExportList(ctx, module, exports, ARRAY_SIZE(exports)) < 0)
        return -1;
    JSValue object = JS_NewObject(ctx);
    if (JS_IsException(object))
        return -1;
    JS_SetPropertyFunctionList(ctx, object, exports, ARRAY_SIZE(exports));
    return JS_SetModuleExport(ctx, module, "default", object);
}

static JSModuleDef *load(JSContext *ctx, const char *name)
{
    JSModuleDef *module = JS_NewCModule(ctx, name, init);
    if (module) {
        JS_AddModuleExportList(ctx, module, exports, ARRAY_SIZE(exports));
        JS_AddModuleExport(ctx, module, "default");
    }
    return module;
}

__attribute__((visibility("default"))) void custom_init_jsapis(void)
{
    registerCModuleLoader("speaker_control", load);
}

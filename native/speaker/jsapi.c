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
static pid_t worker;
static char result[96];
static size_t used;

static JSValue start(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    (void)self;
    if (result_fd >= 0)
        return JS_NewBool(ctx, 0);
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

    int channel[2];
    if (pipe2(channel, O_CLOEXEC | O_NONBLOCK) < 0)
        return JS_ThrowInternalError(ctx, "无法创建状态管道");

    posix_spawn_file_actions_t files;
    int setup = posix_spawn_file_actions_init(&files);
    if (!setup) {
        setup = posix_spawn_file_actions_adddup2(&files, channel[1], STDOUT_FILENO);
        if (!setup)
            setup = posix_spawn_file_actions_addopen(&files, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
        if (!setup) {
            char *const command[] = {"/usr/bin/timeout", "-k", "1", "4", "/bin/sh", script,
                (char *)action, NULL};
            char *const environment[] = {"PATH=/usr/bin:/bin:/usr/sbin:/sbin", NULL};
            setup = posix_spawn(&worker, command[0], &files, NULL, command, environment);
        }
        posix_spawn_file_actions_destroy(&files);
    }
    close(channel[1]);
    if (setup) {
        close(channel[0]);
        return JS_ThrowInternalError(ctx, "无法启动扬声器控制");
    }
    used = 0;
    result_fd = channel[0];
    return JS_NewBool(ctx, 1);
}

static JSValue poll_result(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    (void)self; (void)argc; (void)argv;
    if (result_fd < 0)
        return JS_UNDEFINED;
    ssize_t length = read(result_fd, result + used, sizeof(result) - used);
    if (length < 0 && (errno == EAGAIN || errno == EINTR))
        return JS_NULL;
    if (length > 0) {
        used += length;
        if (used < sizeof(result))
            return JS_NULL;
        used = 0;
    }
    if (length < 0)
        used = 0;

    int status;
    pid_t done = waitpid(worker, &status, WNOHANG);
    if (!done || (done < 0 && errno == EINTR))
        return JS_NULL;
    close(result_fd);
    result_fd = -1;
    return used ? JS_NewStringLen(ctx, result, used) : JS_NewString(ctx, "error command");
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

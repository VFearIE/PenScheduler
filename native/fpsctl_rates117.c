// SPDX-License-Identifier: GPL-3.0-or-later
#define _GNU_SOURCE
#include "vendor/quickjs.h"
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef void *(*choreo_main_fn)(void);
typedef float (*choreo_rate_fn)(void *);

static int valid_level(int32_t fps) {
    return fps == 10 || fps == 20 || fps == 30 || fps == 40 || fps == 45 || fps == 48 || fps == 50 || fps == 60;
}

static int resolve_choreo(void **out_inst, choreo_rate_fn *out_rate, const char **out_err) {
    void *h = dlopen("libfalcon.so", RTLD_NOLOAD | RTLD_LAZY);
    if (!h) h = RTLD_DEFAULT;
    choreo_main_fn main_fn = (choreo_main_fn)dlsym(h, "_ZN7greenui13Choreographer12mainInstanceEv");
    if (!main_fn && h != RTLD_DEFAULT) {
        main_fn = (choreo_main_fn)dlsym(RTLD_DEFAULT, "_ZN7greenui13Choreographer12mainInstanceEv");
    }
    if (!main_fn) {
        *out_err = "missing_mainInstance";
        return 0;
    }
    void *inst = main_fn();
    if (!inst) {
        *out_err = "null_instance";
        return 0;
    }
    choreo_rate_fn rate_fn = (choreo_rate_fn)dlsym(h, "_ZN7greenui13Choreographer14getRefreshRateEv");
    if (!rate_fn && h != RTLD_DEFAULT) {
        rate_fn = (choreo_rate_fn)dlsym(RTLD_DEFAULT, "_ZN7greenui13Choreographer14getRefreshRateEv");
    }
    *out_inst = inst;
    if (out_rate) *out_rate = rate_fn;
    return 1;
}

static int validate_choreo(void *inst, choreo_rate_fn rate_fn, int32_t *out_fps, int32_t *out_iv, const char **out_err) {
    const char *base = (const char *)inst;
    int32_t fps = __atomic_load_n((const int32_t *)(base + 0x20), __ATOMIC_ACQUIRE);
    int32_t iv = __atomic_load_n((const int32_t *)(base + 0x38), __ATOMIC_ACQUIRE);
    uint8_t barrier = __atomic_load_n((const uint8_t *)(base + 0x3c), __ATOMIC_ACQUIRE);
    void *mtx = NULL;
    memcpy(&mtx, base + 0x40, sizeof(mtx));

    if (fps < 1 || fps > 240) {
        *out_err = "invalid_fps_field";
        return 0;
    }
    if (iv < 4 || iv > 250) {
        *out_err = "invalid_interval_field";
        return 0;
    }
    if (barrier > 1 || mtx == NULL) {
        *out_err = "layout_mismatch";
        return 0;
    }
    int exp_raw = (int)(1000.0f / (float)fps);
    int exp_clamped = exp_raw < 8 ? 8 : (exp_raw > 60 ? 60 : exp_raw);
    int diff_raw = iv - exp_raw;
    if (diff_raw < 0) diff_raw = -diff_raw;
    if (iv != exp_raw && iv != exp_clamped && diff_raw > 1) {
        *out_err = "interval_mismatch";
        return 0;
    }
    if (rate_fn) {
        float r = rate_fn(inst);
        int ri = (int)(r + 0.5f);
        if (ri != fps) {
            *out_err = "rate_getter_mismatch";
            return 0;
        }
    }
    if (out_fps) *out_fps = fps;
    if (out_iv) *out_iv = iv;
    return 1;
}

static JSValue js_probe(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
    (void)this_val; (void)argc; (void)argv;
    void *inst = NULL;
    choreo_rate_fn rate_fn = NULL;
    const char *err = NULL;
    int32_t fps = 0, iv = 0;
    char buf[192];

    if (!resolve_choreo(&inst, &rate_fn, &err) || !validate_choreo(inst, rate_fn, &fps, &iv, &err)) {
        snprintf(buf, sizeof(buf), "{\"ok\":false,\"error\":\"%s\"}", err ? err : "unknown");
        return JS_NewString(ctx, buf);
    }
    snprintf(buf, sizeof(buf),
             "{\"ok\":true,\"fps\":%d,\"intervalMs\":%d,\"hasGetter\":%s}",
             (int)fps, (int)iv, rate_fn ? "true" : "false");
    return JS_NewString(ctx, buf);
}

static JSValue js_set_fps(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv) {
    (void)this_val;
    char buf[224];
    int32_t target = 0;
    if (argc < 1 || JS_ToInt32(ctx, &target, argv[0]) != 0 || !valid_level(target)) {
        return JS_NewString(ctx, "{\"ok\":false,\"error\":\"invalid_arg\"}");
    }
    void *inst = NULL;
    choreo_rate_fn rate_fn = NULL;
    const char *err = NULL;
    int32_t old_fps = 0, old_iv = 0;
    if (!resolve_choreo(&inst, &rate_fn, &err) || !validate_choreo(inst, rate_fn, &old_fps, &old_iv, &err)) {
        snprintf(buf, sizeof(buf), "{\"ok\":false,\"error\":\"%s\"}", err ? err : "unknown");
        return JS_NewString(ctx, buf);
    }

    int32_t iv = (int32_t)(1000.0f / (float)target);
    if (iv < 8) iv = 8;
    if (iv > 100) iv = 100;

    char *base = (char *)inst;
    __atomic_store_n((int32_t *)(base + 0x20), target, __ATOMIC_RELEASE);
    __atomic_store_n((int32_t *)(base + 0x38), iv, __ATOMIC_RELEASE);

    snprintf(buf, sizeof(buf),
             "{\"ok\":true,\"fps\":%d,\"intervalMs\":%d,\"prevFps\":%d,\"prevIntervalMs\":%d}",
             (int)target, (int)iv, (int)old_fps, (int)old_iv);
    return JS_NewString(ctx, buf);
}

static int mod_init(JSContext *ctx, JSModuleDef *m) {
    JSValue def = JS_NewObject(ctx);
    if (JS_IsException(def)) return -1;
    JS_SetPropertyStr(ctx, def, "probe", JS_NewCFunction(ctx, js_probe, "probe", 0));
    JS_SetPropertyStr(ctx, def, "setFps", JS_NewCFunction(ctx, js_set_fps, "setFps", 1));
    if (JS_SetModuleExport(ctx, m, "probe", JS_NewCFunction(ctx, js_probe, "probe", 0)) < 0) {
        JS_FreeValue(ctx, def);
        return -1;
    }
    if (JS_SetModuleExport(ctx, m, "setFps", JS_NewCFunction(ctx, js_set_fps, "setFps", 1)) < 0) {
        JS_FreeValue(ctx, def);
        return -1;
    }
    return JS_SetModuleExport(ctx, m, "default", def);
}

static JSModuleDef *mod_load(JSContext *ctx, const char *name) {
    if (strcmp(name, "fpsctl_rates117")) return NULL;
    JSModuleDef *m = JS_NewCModule(ctx, name, mod_init);
    if (!m) return NULL;
    JS_AddModuleExport(ctx, m, "probe");
    JS_AddModuleExport(ctx, m, "setFps");
    JS_AddModuleExport(ctx, m, "default");
    return m;
}

extern void registerCModuleLoader(const char *, JSModuleDef *(*)(JSContext *, const char *));

__attribute__((visibility("default"))) void custom_init_jsapis(void) {
    registerCModuleLoader("fpsctl_rates117", &mod_load);
}

__attribute__((visibility("default"))) int jsapi_check_unload(void) {
    return 0;
}

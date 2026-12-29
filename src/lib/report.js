// 笔上调度 · 本地诊断与签名
// 纯 JS 实现 HMAC-SHA256（QuickJS 无 crypto 模块，无 openssl）

/* ── SHA-256（32 位整数实现，无需 BigInt）─────────────── */
const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]

function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0 }

// input: Uint8Array  ->  output: Uint8Array(32)
export function sha256(input) {
    const len = input.length
    const bitLen = len * 8
    // padding: 1 bit + zeros + 64-bit length
    const withPad = new Uint8Array((((len + 8) >> 6) + 1) << 6)
    withPad.set(input)
    withPad[len] = 0x80
    // 写入 64 位长度（高 32 位必为 0，我们只处理 < 512MB 数据）
    const dv = new DataView(withPad.buffer)
    dv.setUint32(withPad.length - 4, bitLen >>> 0)
    dv.setUint32(withPad.length - 8, Math.floor(bitLen / 4294967296))

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19

    const w = new Int32Array(64)
    for (let off = 0; off < withPad.length; off += 64) {
        for (let i = 0; i < 16; i++) {
            w[i] = dv.getInt32(off + i * 4)
        }
        for (let i = 16; i < 64; i++) {
            const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0
            const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
        }
        let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
        for (let i = 0; i < 64; i++) {
            const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0
            const ch = ((e & f) ^ (~e & g)) >>> 0
            const t1 = (h + S1 + ch + K[i] + w[i]) | 0
            const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0
            const t2 = (S0 + maj) | 0
            h = g; g = f; f = e
            e = (d + t1) | 0
            d = c; c = b; b = a
            a = (t1 + t2) | 0
        }
        h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0
        h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0
    }

    const out = new Uint8Array(32)
    const odv = new DataView(out.buffer)
    odv.setInt32(0, h0); odv.setInt32(4, h1); odv.setInt32(8, h2); odv.setInt32(12, h3)
    odv.setInt32(16, h4); odv.setInt32(20, h5); odv.setInt32(24, h6); odv.setInt32(28, h7)
    return out
}

/* ── HMAC-SHA256 ──────────────────────────────────────── */
export function hmacSha256(keyBytes, msgBytes) {
    let k = keyBytes
    if (k.length > 64) k = sha256(k)
    const kp = new Uint8Array(64)
    kp.set(k)

    const ipad = new Uint8Array(64 + msgBytes.length)
    const opad = new Uint8Array(64 + 32)
    for (let i = 0; i < 64; i++) {
        ipad[i] = kp[i] ^ 0x36
        opad[i] = kp[i] ^ 0x5c
    }
    ipad.set(msgBytes, 64)
    const inner = sha256(ipad)
    opad.set(inner, 64)
    return sha256(opad)
}

export function toHex(bytes) {
    let s = ''
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i]
        s += (b < 16 ? '0' : '') + b.toString(16)
    }
    return s
}

// UTF-8 编码（QuickJS 有 TextEncoder 吗？不一定，自己写）
export function utf8(str) {
    const out = []
    for (let i = 0; i < str.length; i++) {
        let c = str.charCodeAt(i)
        if (c < 0x80) out.push(c)
        else if (c < 0x800) {
            out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f))
        } else if (c >= 0xd800 && c <= 0xdbff) {
            const c2 = str.charCodeAt(++i)
            const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00)
            out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
                0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
        } else {
            out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f))
        }
    }
    return new Uint8Array(out)
}

// 固定只读查询。先在设备端筛掉无关内容，再由 JS 校验范围并重建返回值。
const DISPLAY = [
    'for f in /sys/kernel/debug/dri/0/state /sys/kernel/debug/dri/1/state; do',
    '  [ -r "$f" ] || continue',
    `  grep -Eo 'mode: "[0-9]+x[0-9]+":[[:blank:]]+[0-9]+[[:blank:]]+[0-9]+' "$f" 2>/dev/null | head -n 2`,
    'done',
    'for f in /sys/class/drm/card*-*/modes; do',
    '  [ -r "$f" ] && head -n 8 "$f" 2>/dev/null',
    'done | head -n 16'
].join('\n')

const CONFIG = [
    'for f in /etc/miniapp/resources/cfg.json /userdata/miniapp/resources/cfg.json; do',
    '  [ -r "$f" ] || continue',
    `  grep -Eo '"(width|height|direction|fps_max)"[[:blank:]]*:[[:blank:]]*[0-9]+' "$f" 2>/dev/null | head -n 12`,
    '  break',
    'done',
    'if [ -r /proc/mounts ]; then',
    `  if grep -q ' /etc/miniapp/resources/cfg.json ' /proc/mounts 2>/dev/null; then echo MOUNT=1; else echo MOUNT=0; fi`,
    'fi',
    'for d in /userdisk/secondary /userdata /userdisk; do',
    '  f="$d/miniapp/data/mini_app/pkg/8001910000000099/data/target_fps"',
    '  [ -f "$f" ] && [ -r "$f" ] || continue',
    '  echo "TARGET=$(head -c 16 "$f" 2>/dev/null)"',
    '  break',
    'done'
].join('\n')

const PLATFORM = [
    'get_pcba_version 2>/dev/null | head -n 1',
    'echo OK=1',
    `tr '\\000' '\\n' 2>/dev/null < /proc/device-tree/compatible | grep -ixE 'rockchip,(rk[0-9]{4}|rv[0-9]{4})' | head -n 1`,
    'if [ -S /var/run/miniapp-dbg.socket ]; then echo DBG=1; else echo DBG=0; fi',
    'if [ -s /lib/libfalcon.so ] || [ -s /usr/lib/libfalcon.so ]; then echo FALCON=1; else echo FALCON=0; fi',
    'if [ -S /run/wayland-0 ] || [ -S /tmp/wayland-0 ]; then echo WL=1; else echo WL=0; fi',
    'echo "CPU=$(head -c 32 /sys/devices/system/cpu/present 2>/dev/null)"',
    'd=/sys/devices/system/cpu/cpu0/cpufreq',
    'echo "MAX=$(head -c 16 "$d/cpuinfo_max_freq" 2>/dev/null)"',
    'echo "CUR=$(head -c 16 "$d/scaling_cur_freq" 2>/dev/null)"',
    'echo "TEMP=$(head -c 16 /sys/class/thermal/thermal_zone0/temp 2>/dev/null)"'
].join('\n')

function number(text, max, min = 1) {
    if (!/^\d{1,9}$/.test(text)) return null
    const n = Number(text)
    return n >= min && n <= max ? n : null
}

function size(w, h) {
    return number(w, 16384, 16) && number(h, 16384, 16) ? Number(w) + 'x' + Number(h) : ''
}

function display(text) {
    const hw = { vrefresh: 0, panel_mode: '', pixel_clock_khz: 0, all_modes: [] }
    for (const line of text.split('\n')) {
        const m = line.trim().match(/^mode: "(\d+)x(\d+)":\s+(\d+)\s+(\d+)$/)
        if (m && !hw.panel_mode && size(m[1], m[2]) && number(m[3], 480)) {
            hw.panel_mode = size(m[1], m[2])
            hw.vrefresh = Number(m[3])
            hw.pixel_clock_khz = number(m[4], 5000000) || 0
        }
        const p = line.trim().match(/^(\d+)x(\d+)$/)
        const mode = p && size(p[1], p[2])
        if (mode && hw.all_modes.length < 8 && hw.all_modes.indexOf(mode) < 0) hw.all_modes.push(mode)
    }
    hw.panel_mode = hw.panel_mode || hw.all_modes[0] || ''
    if (hw.panel_mode) {
        const dims = hw.panel_mode.split('x')
        hw.phys_w = Number(dims[0])
        hw.phys_h = Number(dims[1])
        hw.phys_ratio = Math.round(100 * hw.phys_w / hw.phys_h) / 100
    }
    return hw
}

// 限制等待时间，不能取消底层调用。切档超时与恢复由页面控制。
async function bounded(value, ms) {
    let timer
    try {
        return await Promise.race([
            value,
            new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), ms) })
        ])
    } finally { if (timer !== undefined) clearTimeout(timer) }
}

async function query(sh, cmd, until) {
    try {
        const remaining=until ? until-Date.now() : 2000
        if(remaining<=0)return ''
        const text = await bounded(sh(cmd),remaining)
        if (typeof text === 'string' && text.length <= 2048) return text.trim().replace(/\r/g, '')
    } catch (_) { /* 各组独立降级，异常内容不入报告 */ }
    return ''
}

async function overview(sh,until) {
    const rawDisplay = await query(sh, DISPLAY,until)
    const hardware = display(rawDisplay)
    const cfg = await query(sh, CONFIG,until)
    const platform = await query(sh, PLATFORM,until)
    const fields = Object.create(null)
    for (const line of (cfg + '\n' + platform).split('\n')) {
        const pair = line.match(/^(?:"([a-z_]+)"\s*:\s*|([A-Z]+)=)([0-9-]+)$/)
        if (pair) {
            const key = pair[1] || pair[2]
            if (fields[key] === undefined) fields[key] = pair[3]
        }
    }
    const flag = key => fields[key] === '1' ? true : fields[key] === '0' ? false : null
    const soc = platform.match(/^rockchip,(rk3562|rk3566|rk3568|rk3588|rk3326|rv1103|rv1106|rv1126)$/im)
    hardware.soc = soc ? soc[1].toLowerCase() : ''
    hardware.board = boardCode(platform.split('\n')[0])
    hardware.resolution = size(fields.width, fields.height)
    hardware.direction = number(fields.direction, 359, 0)
    const cpu = /^0-(\d{1,3})$/.exec(fields.CPU)
    const recorded = number(fields.TARGET, 480) || 0
    const configured = number(fields.fps_max, 480, 0) || 0
    return {
        diagnostics:{missing_groups:[!rawDisplay && 'display', !cfg && 'config', !platform && 'platform'].filter(Boolean)},
        hardware,
        engine: {
            debug_socket: flag('DBG'), falcon_present: flag('FALCON'),
            wayland_socket: flag('WL'),
            display_backend: flag('WL') ? 'wayland(?)' : hardware.panel_mode ? 'direct-drm(?)' : 'unknown'
        },
        app: {
            cores: fields.CPU === '0' ? 1 : cpu && Number(cpu[1]) < 256 ? Number(cpu[1]) + 1 : null,
            cpu_max_freq: number(fields.MAX, 10000000),
            cpu_cur_freq: number(fields.CUR, 10000000),
            thermal_temp: number(fields.TEMP, 150000, 0)
        },
        shell: { available: fields.OK === '1' },
        system: {},
        fps: {
            cfg_mounted: flag('MOUNT'), cfg_fps_max: configured, recorded_fps: recorded,
            user_set_fps: recorded || configured, from_record: recorded > 0
        }
    }
}


function metric(v){return v!==undefined && /^-?\d+$/.test(String(v).trim())?Number(v):null}
function boardCode(raw) {
    const name=String(raw||'').trim().split(/\s+/)[0]
    if(!/^[A-Za-z0-9][A-Za-z0-9_.+-]{1,62}$/.test(name) || /\d{9}|^[a-f0-9]{12,}$/i.test(name))return ''
    return name
}
function technical(raw,n=120){
    return String(raw||'').replace(/[\x00-\x1f]/g,' ').trim().slice(0,n)
      .replace(/[\w.+-]+@[\w.-]+|(?:[\da-f]{2}[:-]){5}[\da-f]{2}|\b\d{10,}\b|(?:serial(?:no)?|imei|token|password|account)\s*[:= ]\s*\S+/ig,'[redacted]')
}
// 每次手动上传都执行详细查询。各组独立降级，采集不修改运行档位。
export async function collectInfo(read,active=()=>true,deadline=Date.now()+20000,options={}){
    const started=Date.now()
    // 共用截止时刻，预留两次预热、采样和恢复请求的时间。
    const until=deadline-8000
    const runtime=options.runtime?await collectRuntimeInfo(read,options.dir||'',active,Math.min(2500,Math.max(0,until-Date.now()))):null
    const info=await overview(cmd=>active()?read(cmd):'',until)
    if(runtime)info.runtime=runtime
    if(options.enhancementAdaptation===true)info.enhancements=await collectEnhancementInfo(read,options.dir||'',active,Math.min(2500,Math.max(0,until-Date.now())),options.enhancementSnapshot)
    if(options.audioAdaptation===true)info.audio=await collectAudioInfo(read,options.dir||'',active,Math.min(2000,Math.max(0,until-Date.now())),{uiSnapshot:options.uiSnapshot})
    const diag=info.diagnostics
    diag.profile='detailed-v2';diag.timeouts=[];diag.failed=[]
    let section='hardware'
    async function sh(cmd){
        if(!active())throw Error('cancelled')
        const budget=until-Date.now()
        if(budget<=0){diag.budget_exceeded=true;throw Error('deadline')}
        try {
            const command=cmd.replace(/__SECONDS__/g,String(Math.max(1,Math.floor(budget/1000))))
            const data=await bounded(read(command),budget)
            return typeof data==='string'?data.slice(0,12288).trim():''
        }catch(e){
            const field=e && e.message==='timeout'?'timeouts':'failed'
            if(!diag[field].includes(section))diag[field].push(section)
            throw Error('incomplete')
        }
    }
    try {
        const ids = await sh(
            'echo "=DT="; cat /proc/device-tree/model 2>/dev/null | tr -d "\\000"; echo; '+
            'echo "=COMPAT="; cat /proc/device-tree/compatible 2>/dev/null | tr "\\000" " "; echo; '+
            'echo "=OEM="; getprop ro.product.model 2>/dev/null; cat /proc/device-tree/model_number 2>/dev/null | tr -d "\\000"; echo; '+
            'echo "=HWV="; get_pcba_version 2>/dev/null; cat /proc/device-tree/hw_version 2>/dev/null | tr -d "\\000"; echo; '+
            'echo "=KERNEL="; uname -r; echo "=FB="; cat /sys/class/graphics/fb0/virtual_size 2>/dev/null; echo; '+
            'echo "=PANEL="; cat /sys/class/drm/card*-*/panel_name 2>/dev/null | head -1; echo; '+
            'echo "=MODE="; for f in /sys/kernel/debug/dri/0/state /sys/kernel/debug/dri/1/state; do grep -m1 "mode: " "$f" 2>/dev/null; done')
        const idsStr=String(ids)
        function cleanErr(t) {
            return String(t).split('\n').filter(function (x) {
                return x.indexOf('No such file') < 0 && x.indexOf('cat:') < 0 && x.indexOf('Permission denied') < 0
            }).join(' ').trim()
        }
        function segM(name) {
            const re = new RegExp('=' + name + '=[\\s\\S]*?(?==[A-Z0-9_]+=|$)')
            const m = idsStr.match(re)
            if (!m) return ''
            return technical(cleanErr(m[0].replace('=' + name + '=', '')),200)
        }
        info.hardware.dt_model = segM('DT')
        info.hardware.dt_compatible = segM('COMPAT')
        info.hardware.oem_model = segM('OEM')
        info.hardware.hw_version = segM('HWV')

        const hw=info.hardware
        hw.board=boardCode(hw.hw_version)||hw.board
        hw.hw_version=hw.board
        hw.compatible=hw.dt_compatible;hw.soc_raw=hw.dt_model
        hw.kernel=segM('KERNEL');hw.panel_driver=segM('PANEL')
        const mode=segM('MODE').match(/mode:\s*"(\d+x\d+)":\s*([\d a-fx.]+)/i)
        hw.mode_full=mode?mode[1]+': '+mode[2].trim():''
        hw.screen_extra=segM('FB');hw.screen_raw=(hw.panel_mode+' '+hw.screen_extra).trim()
        if(!hw.soc){const soc=hw.dt_compatible.match(/(?:^|,|\s)((?:rk|rv|mt|sm)\d{4}[a-z]?)(?:\s|$)/i);if(soc)hw.soc=soc[1].toLowerCase()}
    }catch(_){info.hardware.error='incomplete'}
    section='system'
    // ── 系统 ──
    try {
        const up = await sh('cut -d. -f1 /proc/uptime 2>/dev/null')
        info.system.uptime = metric(up)

        const bat = await sh('cat /sys/class/power_supply/battery/capacity 2>/dev/null')
        info.system.battery = metric(bat)

        const tmp = await sh('cat /sys/class/power_supply/battery/temp 2>/dev/null')
        info.system.temp = metric(tmp)===null?null:Math.round(metric(tmp)/10)

        const mem = await sh('awk "/MemTotal/{print \\$2}" /proc/meminfo 2>/dev/null')
        info.system.mem_total_kb = metric(mem)

        const df = await sh('df -k /userdata 2>/dev/null | tail -1 | awk "{print \\$4}"')
        info.system.userdata_free_kb = metric(df)

        // 固件和系统资源
        const dev = await sh(
            'echo FW1=$(cat /etc/version 2>/dev/null | head -1);' +
            ' echo FW2=$(cat /etc/os-release 2>/dev/null | grep -m1 PRETTY);' +
            ' echo FW3=$(uname -srm);' +
            ' echo MEMFREE=$(awk "/MemAvailable/{print \\$2}" /proc/meminfo 2>/dev/null);' +
            ' echo LOADAVG=$(cut -d" " -f1-3 /proc/loadavg 2>/dev/null);' +
            ' echo ZRAM=$(ls /sys/block/zram0 2>/dev/null | wc -l);' +
            ' echo SWAP=$(awk "/SwapTotal/{print \\$2}" /proc/meminfo 2>/dev/null);' +
            ' echo APP_COUNT=$(ls /userdata/miniapp/data/mini_app/pkg/ 2>/dev/null | grep -cE "^[0-9]+$" || ls /userdisk/secondary/miniapp/data/mini_app/pkg/ 2>/dev/null | grep -cE "^[0-9]+$");' +
            ' echo PKG_DIR=$(ls -d /userdata/miniapp/data/mini_app/pkg 2>/dev/null || ls -d /userdisk/secondary/miniapp/data/mini_app/pkg 2>/dev/null);' +
            ' echo INIT_VER=$(ls /etc/init.d/ 2>/dev/null | grep -c "^S");' +
            ' echo CHROOT=$(ls /oem 2>/dev/null | wc -l);'
        )
        const dv = {}
        String(dev).split('\n').forEach(function (line) {
            const i = line.indexOf('=')
            if (i > 0) dv[line.slice(0, i).trim()] = line.slice(i + 1).trim()
        })
        info.system.firmware = technical([dv.FW1,dv.FW2].filter(Boolean).join(' | '))
        info.system.kernel_full = dv.FW3 || ''
        info.system.mem_available_kb = metric(dv.MEMFREE)
        info.system.loadavg = dv.LOADAVG || ''
        info.system.has_zram = (metric(dv.ZRAM)) > 0
        info.system.swap_kb = metric(dv.SWAP)
        info.system.installed_apps = metric(dv.APP_COUNT)
        info.system.pkg_dir = dv.PKG_DIR || ''
        info.system.init_scripts = metric(dv.INIT_VER)
    } catch (e) {
        info.system.error = 'incomplete'
    }
    section='app'
    // ── 应用 ──
    try {
        const mver = await sh('cat /etc/miniapp/resources/cfg.json 2>/dev/null | head -1')
        info.app.cfg_head = mver ? 'ok' : 'missing'
        info.app.installed_apps=info.system.installed_apps
        const pid=await getPid(sh)
        if(!pid)info.diagnostics.missing_groups.push('runtime_process')
        if (pid) {
            // 渲染线程名（有 Draw/GL/Choreographer 字样说明引擎在跑多线程渲染）
            const tnames = await sh('for t in /proc/' + pid + '/task/*/comm; do cat $t 2>/dev/null; done | sort -u | head -20')
            const tl = String(tnames).split('\n').map(function (x) { return x.trim() }).filter(Boolean)
            info.app.thread_names = tl.filter(x=>/render|frame|choreo|draw|vsync|compose|wayland|mali|falcon|greenui|gpu|drm|miniapp/i.test(x)).map(x=>technical(x,24))
            info.app.thread_count = tl.length

            // 显示相关的库映射（谁在真正画）
            const maps = await sh('grep -oE "/[a-zA-Z0-9_/.-]*(mali|gbm|drm|EGL|GLES|vulkan)[a-zA-Z0-9_.-]*" /proc/' + pid + '/maps 2>/dev/null | sort -u | head -10')
            info.app.render_libs = String(maps).split('\n').map(function (x) { return x.trim() }).filter(Boolean)

            info.app.render_libs=info.app.render_libs.map(x=>technical(x.split('/').pop()))
            const diag = await sh(
                'P=' + pid + ';' +
                // ① 帧调度器是否存在（线程名/符号）
                ' echo FRAME_THREADS=$(ls /proc/$P/task 2>/dev/null | while read t; do cat /proc/$P/task/$t/comm 2>/dev/null; done | grep -icE "render|frame|choreo|draw|vsync|compose");' +
                // ② 进程是否持有 DRM/fb 设备
                ' echo HAS_DRM_FD=$(ls -l /proc/$P/fd 2>/dev/null | grep -c "dri\\|fb0");' +
                // ③ 进程的 fd 总数（判断是否正常初始化）
                ' echo FD_COUNT=$(ls /proc/$P/fd 2>/dev/null | wc -l);' +
                // ④ 是否链接 libwayland（Wayland 后端的铁证）
                ' echo WLD=$(grep -c "libwayland" /proc/$P/maps 2>/dev/null);' +
                // ⑤ 是否链接 libmali（GPU 加速是否启用）
                ' echo MALI=$(grep -c "libmali\\|/dev/mali" /proc/$P/maps 2>/dev/null);' +
                // ⑥ 是否链接 libfalcon（引擎形态）
                ' echo FALCON=$(grep -c "libfalcon" /proc/$P/maps 2>/dev/null);' +
                // ⑦ 是否链接 greenui（RK3562 系标志）
                ' echo GREENUI=$(grep -c "greenui" /proc/$P/maps 2>/dev/null);' +
                // ⑧ 线程总数
                ' echo THREADS=$(ls /proc/$P/task 2>/dev/null | wc -l);' +
                // ⑨ CPU 核数与频率上限
                ' echo NR_CPU=$(cat /sys/devices/system/cpu/present 2>/dev/null);' +
                ' echo MAXFREQ=$(cat /sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq 2>/dev/null);' +
                ' echo CURFREQ=$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null);' +
                ' echo GOV=$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null);' +
                // ⑩ GPU 频率（可用说明 GPU 在工作）
                ' echo GPU_FREQ=$(cat /sys/class/devfreq/*mali*/cur_freq 2>/dev/null | head -1);' +
                ' echo GPU_GOV=$(cat /sys/class/devfreq/*mali*/governor 2>/dev/null | head -1);' +
                // ⑪ 温度（降频线索）
                ' echo TEMP=$(cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null);' +
                // ⑫ 是否超频/限频
                ' echo CPOLICY=$(ls /sys/devices/system/cpu/cpufreq/ 2>/dev/null | tr "\\n" ",")' 
            )
            const dm = {}
            String(diag).split('\n').forEach(function (line) {
                const i = line.indexOf('=')
                if (i > 0) dm[line.slice(0, i).trim()] = line.slice(i + 1).trim()
            })
            info.app.frame_threads = metric(dm.FRAME_THREADS)
            info.app.has_drm_fd = metric(dm.HAS_DRM_FD)
            info.app.fd_count = metric(dm.FD_COUNT)
            info.app.link_wayland = metric(dm.WLD)
            info.app.link_mali = metric(dm.MALI)
            info.app.link_falcon = metric(dm.FALCON)
            info.app.link_greenui = metric(dm.GREENUI)
            info.app.thread_total = metric(dm.THREADS)
            info.app.cpu_present = dm.NR_CPU || ''
            if(metric(dm.MAXFREQ)!==null)info.app.cpu_max_freq = metric(dm.MAXFREQ)
            if(metric(dm.CURFREQ)!==null)info.app.cpu_cur_freq = metric(dm.CURFREQ)
            info.app.cpu_governor = dm.GOV || ''
            info.app.gpu_cur_freq = metric(dm.GPU_FREQ)
            info.app.gpu_governor = dm.GPU_GOV || ''
            if(metric(dm.TEMP)!==null)info.app.thermal_temp = metric(dm.TEMP)
            info.app.cpufreq_policy = dm.CPOLICY || ''
        }

        // ── DRM 细节（多卡片机型）──
        const cards = await sh('ls /sys/class/drm/ 2>/dev/null | grep -E "^card[0-9]" | head -5')
        info.app.drm_cards = String(cards).split('\n').map(function (x) { return x.trim() }).filter(Boolean)

        // 各 connector 的状态与模式（P5/X6Pro 可能有多屏）
        const conns = await sh('for c in /sys/class/drm/card*/card*-*/; do n=$(basename $c); s=$(cat $c/status 2>/dev/null); m=$(cat $c/modes 2>/dev/null | head -1); [ "$s" = "connected" ] && echo "$n|$s|$m"; done 2>/dev/null')
        info.app.connectors = String(conns).split('\n').filter(function (x) { return x.indexOf('|') > 0 }).map(function (line) {
            const p = line.split('|')
            return { name: p[0], status: p[1], mode: p[2] || '' }
        })

        // debugfs 是否可读（决定能否读到 vrefresh）
        const dfs = await sh('cat /sys/kernel/debug/dri/0/state 2>/dev/null | head -1')
        info.app.debugfs_ok = String(dfs).length > 0
    } catch (e) {
        info.app.error = 'incomplete'
    }
    section='shell'
    // ── Shell 能力（极端情况记录）—— 合并为一条命令 ──
    try {
        const sc = await sh(
            'echo OK=$(echo 1 2>/dev/null);' +
            ' echo FA=$(command -v freq_adj >/dev/null 2>&1 && echo 1 || echo 0);' +
            ' echo CU=$(command -v curl >/dev/null 2>&1 && echo 1 || echo 0);' +
            ' echo SH=$(command -v sha256sum >/dev/null 2>&1 && echo 1 || echo 0);' +
            ' echo PP=$(command -v pidof >/dev/null 2>&1 && echo 1 || echo 0);' +
            ' echo MO=$(command -v mount >/dev/null 2>&1 && echo 1 || echo 0);' +
            ' echo CH=$(command -v chattr >/dev/null 2>&1 && echo 1 || echo 0)'
        )
        if(sc.length>512)throw Error()
        const sm = {}
        String(sc).split('\n').forEach(function (line) {
            const i = line.indexOf('=')
            if (i > 0) sm[line.slice(0, i).trim()] = line.slice(i + 1).trim()
        })
        info.shell.available = sm.OK === '1'
        info.shell.freq_adj = sm.FA === '1'
        info.shell.curl = sm.CU === '1'
        info.shell.sha256sum = sm.SH === '1'
        info.shell.pidof = sm.PP === '1'
        info.shell.mount = sm.MO === '1'
        info.shell.chattr = sm.CH === '1'
    } catch (e) {
        info.shell.available = false
        info.shell.error = 'incomplete'
    }

    section='graphics'
    try {
        const drmDrv = await sh('cat /sys/class/drm/card0/device/uevent 2>/dev/null | grep DRIVER | cut -d= -f2')
        info.engine.drm_driver = String(drmDrv).trim()

        // GPU 驱动（如果有）
        const gpu = await sh('test -e /sys/class/misc/mali0 && echo mali || (ls /dev/dri/renderD* 2>/dev/null | head -1)')
        info.engine.gpu = String(gpu).trim()

        // ★ 1.0.4：显示后端判定（社区 Skill 定义的 4 类：direct-drm / wayland / cvi-fb / falcon-rgb565）
        // wayland 存在的三个标志：wayland socket、Xwayland、weston
        const wl = await sh(
            'echo "=WL="; ls /run/wayland-* /tmp/wayland-* /run/user/*/wayland-* 2>/dev/null | head -3; ' +
            'echo "=WESTON="; which weston 2>/dev/null; ls /usr/bin/weston* /usr/lib/weston/* 2>/dev/null | head -2; ' +
            'echo "=WLSO="; ls /usr/lib/*wayland* /usr/lib/libwayland* 2>/dev/null | head -4; ' +
            'echo "=GST="; command -v gst-inspect-1.0 2>/dev/null; ls /usr/lib/gstreamer-1.0/gst-plugin-* /usr/lib/gstreamer-1.0/libgst* 2>/dev/null | head -3; ' +
            'echo "=COMPOSITOR="; for p in weston wayland-compositor; do pidof "$p" >/dev/null 2>&1 && echo "$p"; done'
        )
        const wlStr = String(wl)
        function segW(n) {
            const re = new RegExp('=' + n + '=[\\s\\S]*?(?==[A-Z]+=|$)')
            const m = wlStr.match(re)
            if (!m) return []
            return m[0].replace('=' + n + '=', '').trim().split('\n')
                .map(function (x) { return x.trim() }).filter(Boolean)
        }
        info.engine.wayland_sock = segW('WL').slice(0, 3)
        info.engine.weston_bin = segW('WESTON').slice(0, 2).join(' ') || ''
        info.engine.wayland_libs = segW('WLSO').slice(0, 4)
        info.engine.gst_available = segW('GST').length > 0
        info.engine.gst_bins = segW('GST').slice(0, 3)
        info.engine.compositor_proc = segW('COMPOSITOR').slice(0, 3).join(' ') || ''
        // 后端判定（4 类：wayland / direct-drm / cvi-fb / unknown）
        // 判据：weston/wayland socket 存在 → wayland；有 DRM 且有 falcon → direct-drm
        const hasWayland = (info.engine.weston_bin && info.engine.weston_bin.length > 0)
            || (info.engine.wayland_sock && info.engine.wayland_sock.length > 0)
            || (info.engine.compositor_proc && info.engine.compositor_proc.length > 0)
        if (hasWayland) {
            info.engine.display_backend = 'wayland'
        } else if (info.hardware && info.hardware.mode_full) {
            info.engine.display_backend = 'direct-drm'
        } else if (info.hardware && info.hardware.all_modes && info.hardware.all_modes.length > 0) {
            info.engine.display_backend = 'direct-drm(?)'
        } else {
            info.engine.display_backend = 'unknown'
        }

        // 显示相关库列表（不含全盘 find）
        const dispLibs = await sh('ls /lib/libdrm* /lib/libmali* /lib/libEGL* /lib/libGLES* /lib/libgbm* 2>/dev/null | head -8')
        info.engine.display_libs = String(dispLibs).split('\n').map(function(x){return x.trim()}).filter(Boolean)
        const drmRaw = await sh(
            'for c in /sys/kernel/debug/dri/0/state /sys/kernel/debug/dri/1/state; do ' +
            '[ -r "$c" ] && { echo "== $c =="; head -c 900 "$c"; echo; }; done 2>/dev/null | head -c 1800; ' +
            'echo "=SYSFS="; ' +
            'for d in /sys/class/drm/card*/; do ' +
            'n=$(basename "$d"); echo -n "$n:"; ' +
            'cat "$d/status" 2>/dev/null | tr -d "\\n"; echo -n "/"; ' +
            'cat "$d/modes" 2>/dev/null | head -1 | tr -d "\\n"; echo -n "/"; ' +
            'cat "$d/enabled" 2>/dev/null | tr -d "\\n"; echo; ' +
            'done 2>/dev/null | head -8'
        )
        const drmStr = String(drmRaw).trim()
        const sysfsIdx = drmStr.indexOf('=SYSFS=')
        if (sysfsIdx >= 0) {
            info.engine.drm_state_raw = drmStr.slice(0, sysfsIdx).trim().slice(0, 1700)
            info.engine.drm_sysfs = drmStr.slice(sysfsIdx + 8).trim().split('\n')
                .map(function (x) { return x.trim() }).filter(Boolean).slice(0, 8)
        } else {
            info.engine.drm_state_raw = drmStr.slice(0, 1900)
            info.engine.drm_sysfs = []
        }

        const e=info.engine
        e.drm_state_raw=e.drm_state_raw.split('\n').map(l=>l.trim()).filter(l=>/^(?:mode:|active=|enable=|crtc\[|connector\[|plane\[|format=|size=|rotation=|crtc=)/i.test(l)).map(l=>technical(l,200)).join('\n')
        e.miniapp_maps=info.app.render_libs||[]
        e.threads2=info.app.thread_names||[]
        e.libs_usr=String(await sh('ls /usr/lib/*drm* /usr/lib/*mali* /usr/lib/*gbm* /usr/lib/*falcon* /usr/lib/libEGL* /usr/lib/libGLES* 2>/dev/null | head -20')).split('\n').filter(Boolean)
        if(e.compositor_proc || (e.wayland_sock.length && info.app.link_wayland)) e.display_backend='wayland'
        else if(info.app.has_drm_fd && !info.app.link_wayland) e.display_backend='direct-drm'
        else if(e.display_backend==='wayland') e.display_backend='wayland(?)'
    } catch(_){info.engine.graphics_error='incomplete'}
    section='engine'
    try {
        const e=info.engine
        const scan=await sh([
            'lib=; for f in /lib/libfalcon.so /usr/lib/libfalcon.so /oem/*/lib/libfalcon.so /lib/libfalcon.so.* /usr/lib/libfalcon.so.*; do',
            ' [ -s "$f" ] || continue; echo "PATHF=$f"; if [ -z "$lib" ]; then lib=$f; fi',
            'done',
            'if [ -n "$lib" ]; then',
            ' echo "SIZE=$(stat -c %s "$lib" 2>/dev/null)"',
            ' echo "HASH=$(md5sum "$lib" 2>/dev/null | cut -d" " -f1)"',
            ' if command -v timeout >/dev/null && command -v strings >/dev/null; then',
            '  (timeout __SECONDS__ strings "$lib" 2>/dev/null; echo "RC=$?") | LC_ALL=C grep -oE "fps_max|setRenderConfig|refreshRate|Choreographer|DbgCmdMod|DbgLoader|CmdSrv|miniapp-dbg|DbgCmd|Performance|^RC=[0-9]+$"',
            ' elif command -v timeout >/dev/null; then',
            '  LC_ALL=C timeout __SECONDS__ grep -aoE "fps_max|setRenderConfig|refreshRate|Choreographer|DbgCmdMod|DbgLoader|CmdSrv|miniapp-dbg|DbgCmd|Performance" "$lib" 2>/dev/null; echo "RC=$?"',
            ' fi',
            'fi'
        ].join('\n'))
        const lines=scan.split('\n')
        const val=k=>(lines.find(x=>x.startsWith(k+'='))||'').slice(k.length+1)
        e.falcon_paths=lines.filter(x=>x.startsWith('PATHF=')).slice(0,4).map(x=>technical(x.slice(6)))
        e.falcon_size=number(val('SIZE'),1e9);e.falcon_md5=/^[a-f0-9]{32}$/.test(val('HASH'))?val('HASH'):''
        if(e.falcon_paths.length)e.falcon_present=true
        const complete=['0','1'].includes(val('RC'))
        const count=k=>complete?lines.filter(x=>x===k).length:null
        const has=k=>complete?count(k)>0:null
        e.supports_fps_max=has('fps_max');e.fps_max_hits=count('fps_max')
        e.has_choreographer=has('Choreographer');e.has_setrender_route=has('setRenderConfig')
        e.has_refresh_rate_sym=has('refreshRate')
        e.sym_dbgcmd=count('DbgCmdMod');e.sym_dbgloader=count('DbgLoader');e.sym_cmdsrv=count('CmdSrv')
        e.sym_dbgsock=count('miniapp-dbg');e.sym_dbgcmd2=count('DbgCmd');e.sym_perf=count('Performance')
        if(!complete)diag.missing_groups.push('falcon_symbols')
    }catch(_){info.engine.error='incomplete'}
    section='runtime'
    try {
        const e=info.engine
        const raw=await sh('for f in /usr/bin/miniapp /bin/miniapp; do [ -s "$f" ] || continue; echo "$f"; md5sum "$f" 2>/dev/null | cut -d" " -f1; timeout __SECONDS__ grep -aocE "greenui|Choreographer" "$f" 2>/dev/null; break; done')
        const lines=raw.split('\n')
        e.miniapp_bin=/^\/(usr\/)?bin\/miniapp$/.test(lines[0])?lines[0]:''
        e.miniapp_md5=/^[a-f0-9]{32}$/.test(lines[1])?lines[1]:''
        e.miniapp_greenui_hits=number(lines[2],1e7,0)
        e.miniapp_has_greenui=e.miniapp_greenui_hits===null?null:e.miniapp_greenui_hits>0
        const q=await sh('for f in /lib/libquickjs.so /usr/lib/libquickjs.so; do [ -s "$f" ] || continue; timeout __SECONDS__ strings "$f" 2>/dev/null | grep -m1 -oE "20[0-9]{6}"; break; done')
        e.quickjs=/^20\d{6}$/.test(q)?q:''
    }catch(_){info.engine.runtime_error='incomplete'}
    for(const key of ['system','app','hardware','engine','shell'])if(info[key].error&&!diag.failed.includes(key))diag.failed.push(key)
    if(Date.now()>=until)diag.budget_exceeded=true
    diag.duration_ms=Date.now()-started
    diag.unavailable=[]
    for(const g of ['hardware','app','engine','system','fps','shell'])for(const k of Object.keys(info[g])){
        const v=info[g][k]
        if(v==null||v===''||(Array.isArray(v)&&!v.length))diag.unavailable.push(g+'.'+k)
    }
    return info
}
async function getPid(read){
    let pid=await query(read,'pidof miniapp 2>/dev/null')
    if(!pid)pid=await query(read,'pgrep miniapp 2>/dev/null')
    return /^[1-9]\d{0,6}$/.test(pid) && Number(pid)<=4194304?pid:''
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

// 第 2 字段 comm 可含空格、括号。按最后一个右括号定位 stat 的 14、15、22 字段。
function sample(text, pid) {
    const end = text.lastIndexOf(') ')
    if (!text.startsWith(pid + ' (') || end < 0) return null
    const fields = text.slice(end + 2).split(/\s+/)
    const valid = v => /^\d+$/.test(v) && Number.isSafeInteger(Number(v))
    if (!valid(fields[11]) || !valid(fields[12]) || !valid(fields[19])) return null
    const ticks = Number(fields[11]) + Number(fields[12])
    return Number.isSafeInteger(ticks) ? { ticks, start: fields[19] } : null
}

async function readSample(sh, pid) {
    return sample(await query(sh, 'cat /proc/' + pid + '/stat 2>/dev/null'), pid)
}

async function stopDriver(stop, driveRedraw) {
    if (typeof stop === 'function') {
        try { if (await bounded(stop(), 500) !== false) return } catch (_) { /* 由旧接口兜底 */ }
    }
    if (await bounded(driveRedraw(false), 500) === false) throw Error('stop_failed')
}

// CPU ticks 负载代理。页面负责串行调用、退出清理和 finally 恢复原档位。
export async function probeFps(sh, setFps, driveRedraw) {
    const out = { ok: false, ticks10: 0, ticks60: 0, ratio: null, effective: false }
    let stage = 'pid_unavailable'
    let start
    try {
        const pid = await getPid(sh)
        if (!/^[1-9]\d{0,6}$/.test(pid) || Number(pid) > 4194304) return { ...out, err: stage }
        for (const fps of [10, 60]) {
            stage = 'set_failed'
            const result = await setFps(fps)
            out['accepted'+fps]=result===true
            // false 表示接口未接受。保留两个等长观测窗口，结果单独标注。null 表示页面取消。
            if (result !== true && result !== false && result !== undefined) return { ...out, err: stage }
            if(result===false)out.referenceOnly=true
            let stop
            let ticks
            try {
                stage = 'drive_failed'
                stop = await bounded(driveRedraw(true), 500)
                if (stop === false) return { ...out, err: stage }
                await wait(400)
                stage = 'sample_invalid'
                const first = await readSample(sh, pid)
                if (!first || (start !== undefined && first.start !== start)) return { ...out, err: stage }
                start = first.start
                const begin=Date.now()
                await wait(1800)
                const last = await readSample(sh, pid)
                if (!last || last.start !== start || last.ticks <= first.ticks) return { ...out, err: stage }
                ticks = last.ticks - first.ticks
                out['ms'+fps]=Date.now()-begin
            } finally {
                const previous = stage
                stage = 'stop_failed'
                await stopDriver(stop, driveRedraw)
                stage = previous
            }
            out['ticks' + fps] = ticks
            if (fps === 10) await wait(200)
        }
        if(out.ms10<1600 || out.ms60<1600 || out.ms10>2200 || out.ms60>2200 || Math.abs(out.ms60-out.ms10)>180)return {...out,err:'timing_unstable'}
        out.ratio = Math.round(100 * out.ticks60 / out.ticks10) / 100
        out.effective = !out.referenceOnly && out.accepted10 && out.accepted60 && out.ticks60 >= 1.75 * out.ticks10
        if(out.referenceOnly)out.reason='set_unconfirmed' 
        out.ok = true
    } catch (_) { out.err = stage }
    return out
}

// Passive 1.1.0 evidence. Never load fpsctl, call a debug socket, change FPS or read raw
// commands/environment/network/device identifiers. Each fixed group has output/time caps.
const RUNTIME_STATE = [
    'echo RUNTIME110=1',
    'echo "BOOT=$(head -c 40 /proc/sys/kernel/random/boot_id 2>/dev/null)"',
    'echo "UP=$(head -c 64 /proc/uptime 2>/dev/null)"',
    'echo "LOAD=$(head -c 32 /proc/loadavg 2>/dev/null | cut -d" " -f1-3)"',
    'grep -E "^(MemAvailable|SwapFree|Dirty):" /proc/meminfo 2>/dev/null | head -n 3',
    'echo "WAKE=$(head -c 24 /sys/power/wakeup_count 2>/dev/null)"',
    'echo "IRQ=$(head -c 16 /sys/power/pm_wakeup_irq 2>/dev/null)"',
    'echo "SLEEP=$(head -c 80 /sys/power/mem_sleep 2>/dev/null)"',
    'echo "SCREEN=$(head -c 24 /tmp/.screen_state 2>/dev/null)"',
    'for key in success fail failed_freeze failed_prepare failed_suspend failed_resume; do',
    ' f=/sys/power/suspend_stats/$key; [ -r "$f" ] && echo "SUSPEND_$key=$(head -c 20 "$f" 2>/dev/null)"',
    'done',
    'set -- $(pidof miniapp 2>/dev/null); echo "PROCESSES=$#"; p=$1',
    'case "$p" in ""|*[!0-9]*) ;; *)',
    ' echo "PID=$p"',
    ' if [ -r /proc/$p/stat ]; then',
    '  IFS= read -r line < /proc/$p/stat; rest=${line##*) }; set -- $rest; echo "PROCESS_STATE=$1"; echo "START_TICKS=${20}"',
    ' fi',
    ' grep -E "^(VmRSS|Threads):" /proc/$p/status 2>/dev/null | head -n 2',
    ' ;; esac'
].join('\n')

function runtimeDir(dir){return typeof dir==='string' && /^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir)}
function receiptCommand(dir){
    if(!runtimeDir(dir))return ''
    return [
        'echo RECEIPTS110=1',
        'cd '+dir+' || exit 1',
        'for f in target_fps model_mode layout_mode extreme_mode hold.status smooth.state resume.pending resume.ok; do',
        ' [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] || continue',
        ' echo "FILE=$f"; head -c 192 "$f" 2>/dev/null; echo',
        'done',
        // Only a presence/executable flag; hook contents and script command bodies stay private.
        'for f in boot.sh smooth.sh; do',
        ' if [ -f "$f" ] && [ ! -L "$f" ]; then if [ -x "$f" ]; then echo "$f=executable"; else echo "$f=present"; fi; else echo "$f=missing"; fi',
        ' if [ "$f" = boot.sh ] && [ -f "$f" ] && [ ! -L "$f" ]; then',
        '  head -c 160 "$f" 2>/dev/null | grep -Eo "HOLD108 PenScheduler [0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}" | head -n 1',
        ' fi',
        'done',
        'for name in hold smooth; do',
        ' f=$name.lock; if [ -f "$f" ] && [ ! -L "$f" ]; then',
        ' inode=$(stat -c %i "$f" 2>/dev/null); echo "LOCK_$name=$inode"',
        // /proc/locks gives current owner PID without acquiring/releasing the helper lock.
        '  case "$inode" in ""|*[!0-9]*) ;; *) awk -v i="$inode" -v n="$name" \'$2=="FLOCK" && $6 ~ (":" i "$") {print "LOCKPID_" n "=" $5; exit}\' /proc/locks 2>/dev/null;; esac',
        ' fi',
        'done',
        'for f in /userdisk/skip_re/skip_login.sh /userdata/skip_re/skip_login.sh; do',
        ' [ -f "$f" ] && [ -r "$f" ] || continue',
        ' echo "HOOK_PRESENT=1"',
        ' [ -x "$f" ] && echo "HOOK_EXEC=1"',
        ' h=$(readlink -f "$f" 2>/dev/null); case "$h" in /userdisk/*|/userdata/*) echo "HOOK_TARGET=data";; *) echo "HOOK_TARGET=other";; esac',
        ' attrs=$(lsattr -d "$f" 2>/dev/null); attrs=${attrs%% *}',
        ' case "$attrs" in *i*) echo "HOOK_IMMUTABLE=1";; esac',
        ' case "$attrs" in *a*) echo "HOOK_APPEND=1";; esac',
        ' n=$(grep -Fxc "[ -x '+dir+'/boot.sh ] && '+dir+'/boot.sh &" "$f" 2>/dev/null); echo "HOOK_MATCHES=$n"',
        ' if [ "$n" = 1 ]; then echo "HOOK_ENTRY=1"; fi',
        'done'
    ].join('\n')
}
// Never return raw kernel/app log lines, addresses, paths, tickets, notes or native stack data.
// The scan is bounded to tails of fixed log sources; pstore file names never leave the device.
const TRACE_STATE = [
    'echo TRACE110=1',
    'scan(){',
    ' LC_ALL=C awk \'BEGIN{IGNORECASE=1} {',
    ' s=tolower($0);',
    ' if(s ~ /^dmesg_rc=[0-9]+$/){split(s,a,"=");printf "read_ok=%d\\n",a[2]==0;next}',
    ' if(s ~ /kernel panic|not syncing/) panic++;',
    ' if(s ~ /out of memory|oom-kill|killed process/) oom++;',
    ' if(s ~ /segfault|segmentation fault/) segfault++;',
    ' if(s ~ /watchdog|soft lockup|hard lockup/) watchdog++;',
    ' if(s ~ /suspend entry|pm: suspend/) suspend++;',
    ' if(s ~ /suspend exit|pm: resume/) resume++;',
    ' if(index(s,"i/o error") || s ~ /read-only file system|no space left/) storage++;',
    ' if(s ~ /[[]ps(109|110)?[]]/ && s ~ /fail|error|timeout/) app_failure++;',
    ' } END{printf "panic=%d\\noom=%d\\nsegfault=%d\\nwatchdog=%d\\nsuspend=%d\\nresume=%d\\nstorage=%d\\napp_failure=%d\\n",panic,oom,segfault,watchdog,suspend,resume,storage,app_failure}\'',
    '}',
    'if command -v dmesg >/dev/null 2>&1; then',
    ' echo SOURCE=kernel_current',
    ' (dmesg 2>/dev/null; echo "DMESG_RC=$?") | tail -c 16384 | { scan; }',
    'fi',
    'n=0; for f in /sys/fs/pstore/console-ramoops* /sys/fs/pstore/dmesg-ramoops* /proc/last_kmsg; do',
    ' [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] || continue',
    ' n=$((n+1)); [ "$n" -le 3 ] || break',
    ' echo SOURCE=previous_boot; tail -c 16384 "$f" 2>/dev/null | scan',
    'done',
    'for f in /userdata/applog/YD_PEN_APP.log.1 /userdata/applog/YD_PEN_APP.log; do',
    ' [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] || continue',
    ' echo SOURCE=app_log; tail -c 16384 "$f" 2>/dev/null | scan',
    'done'
].join('\n')

function runtimeNumber(raw,max=Number.MAX_SAFE_INTEGER){
    if(!/^\d{1,16}$/.test(String(raw)))return null
    const n=Number(raw);return Number.isSafeInteger(n)&&n<=max?n:null
}
function parseRuntime(raw){
    const out={}
    for(const line of raw.split('\n')){
        const m=/^([A-Za-z_]+)=(.*)$/.exec(line)
        if(m){
            const k=m[1],v=m[2]
            if(k==='BOOT' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v))out.boot_id=v
            if(k==='UP' && /^\d{1,10}(?:\.\d{1,2})? \d{1,12}(?:\.\d{1,2})?$/.test(v))out.uptime_s=Number(v.split(' ')[0])
            if(k==='LOAD' && /^\d{1,5}\.\d{1,2} \d{1,5}\.\d{1,2} \d{1,5}\.\d{1,2}$/.test(v))out.loadavg=v.split(' ').map(Number)
            if(k==='PROCESS_STATE' && /^[RSDZTtIXPW]$/.test(v))out.process_state=v
            if(k==='SCREEN' && /^screen_on=[01]$/.test(v))out.screen_on=v==='screen_on=1'
            if(k==='SLEEP'){
                const mode=/(?:^|\s)\[(s2idle|shallow|deep)\](?:\s|$)/.exec(v)
                if(mode)out.sleep_mode=mode[1]
            }
            const map={WAKE:'wakeup_count',IRQ:'wakeup_irq',PID:'pid',START_TICKS:'start_ticks',PROCESSES:'process_count'}
            if(map[k] && runtimeNumber(v,k==='PID'?4194304:undefined)!==null)out[map[k]]=Number(v)
            if(/^SUSPEND_(success|fail|failed_freeze|failed_prepare|failed_suspend|failed_resume)$/.test(k)&&runtimeNumber(v)!==null){
                if(!out.suspend)out.suspend={};out.suspend[k.slice(8)]=Number(v)
            }
        }
        const mem=/^(MemAvailable|SwapFree|Dirty|VmRSS|Threads):\s+(\d{1,12})(?: kB)?$/.exec(line)
        if(mem){const names={MemAvailable:'mem_available_kb',SwapFree:'swap_free_kb',Dirty:'dirty_kb',VmRSS:'rss_kb',Threads:'threads'};out[names[mem[1]]]=Number(mem[2])}
    }
    return out
}
function parseReceipts(raw){
    const out={settings:{},receipts:{},scripts:{},locks:{},hook:{present:false,entry:false}}
    let file=''
    for(const line of raw.split('\n')){
        if(line.startsWith('FILE=')){file=line.slice(5);continue}
        const script=/^(boot|smooth)\.sh=(missing|present|executable)$/.exec(line)
        if(script){out.scripts[script[1]]=script[2];file='';continue}
        const version=/^HOLD108 PenScheduler (\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(line)
        if(version){out.scripts.hold_version=version[1];file='';continue}
        if(line==='HOOK_PRESENT=1'){out.hook.present=true;file='';continue}
        if(line==='HOOK_ENTRY=1'){out.hook.entry=true;file='';continue}
        const lock=/^(LOCK|LOCKPID)_(hold|smooth)=(\d{1,16})$/.exec(line)
        if(lock && runtimeNumber(lock[3],lock[1]==='LOCKPID'?4194304:undefined)!==null){
            if(!out.locks[lock[2]])out.locks[lock[2]]={}
            out.locks[lock[2]][lock[1]==='LOCK'?'inode':'owner_pid']=Number(lock[3]);file='';continue
        }
        const attr=/^HOOK_(EXEC|IMMUTABLE|APPEND)=1$/.exec(line)
        if(attr){out.hook[{EXEC:'executable',IMMUTABLE:'immutable',APPEND:'append_only'}[attr[1]]]=true;file='';continue}
        const matches=/^HOOK_MATCHES=(\d{1,4})$/.exec(line)
        if(matches){out.hook.matches=(out.hook.matches||0)+Number(matches[1]);file='';continue}
        const target=/^HOOK_TARGET=(data|other)$/.exec(line)
        if(target){out.hook.target_partition=target[1];file='';continue}
        if(file==='target_fps' && /^(10|20|30|45|48|60)$/.test(line))out.settings.target_fps=Number(line)
        if(file==='model_mode' && /^(auto|A|B|C|D)$/.test(line))out.settings.model_mode=line
        if(file==='layout_mode' && /^(auto|landscape|portrait)$/.test(line))out.settings.layout_mode=line
        if(file==='extreme_mode' && /^(0|1)$/.test(line))out.settings.extreme_mode=line==='1'
        let m
        if(file==='hold.status' && (m=/^(\d{1,7})-(\d{1,16}) ([01])$/.exec(line)) && runtimeNumber(m[1],4194304)!==null && runtimeNumber(m[2])!==null)out.receipts.hold={pid:Number(m[1]),start_ticks:Number(m[2]),ok:m[3]==='1'}
        if(file==='smooth.state' && (m=/^(\d{1,7})-(\d{1,16}) ([ABC]) (10|20|30|45|48|60) ([01]) (\d{1,10}) ([01])$/.exec(line)) && runtimeNumber(m[1],4194304)!==null && runtimeNumber(m[2])!==null)out.receipts.smooth={pid:Number(m[1]),start_ticks:Number(m[2]),model:m[3],fps:Number(m[4]),extreme:m[5]==='1',actual:Number(m[6]),hot:m[7]==='1'}
        if(['resume.pending','resume.ok'].includes(file) && (m=/^(\d{1,7})-(\d{1,16}) (10|20|30|45|48|60)(?: (\d{1,3}) (\d{1,3}))? [a-f0-9-]{36}$/.exec(line)) && runtimeNumber(m[1],4194304)!==null && runtimeNumber(m[2])!==null)out.receipts[file==='resume.ok'?'restore_ok':'restore_pending']={pid:Number(m[1]),start_ticks:Number(m[2]),fps:Number(m[3]),...(m[4]?{interval_ms:Number(m[4]),previous_fps:Number(m[5])}:{})}
    }
    return out
}
function parseTraces(raw){
    const sources={};let target
    for(const line of raw.split('\n')){
        const group=/^SOURCE=(kernel_current|previous_boot|app_log)$/.exec(line)
        if(group){target=sources[group[1]]||(sources[group[1]]={samples:0,counts:{}});target.samples++;continue}
        const readable=/^read_ok=([01])$/.exec(line)
        if(target && readable)target.read_ok=readable[1]==='1'
        const count=/^(panic|oom|segfault|watchdog|suspend|resume|storage|app_failure)=(\d{1,6})$/.exec(line)
        if(target && count)target.counts[count[1]]=(target.counts[count[1]]||0)+Number(count[2])
    }
    return {sources,kind:'signature_counts_only',previous_boot_available:!!sources.previous_boot}
}
function holdEventsCommand(dir){
    if(!runtimeDir(dir))return ''
    return ['echo EVENTS110=1','cd '+dir+' || exit 1',
        'for f in hold.events.1 hold.events; do',
        ' [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] || continue',
        ' echo EVENTS_SOURCE=$f; tail -c 6144 "$f" 2>/dev/null | tail -n 48',
        'done'].join('\n')
}
function parseHoldEvents(raw){
    const out={events:[],sources:[],limit:64,boot_verified:false};let source=''
    for(const line of raw.split('\n')){
        const marker=/^EVENTS_SOURCE=(hold\.events(?:\.1)?)$/.exec(line)
        if(marker){source=marker[1];out.sources.push(source);continue}
        const m=/^(\d{1,12}) (start|sleep|wake|resume-gap|desktop|apply-ok|apply-failed|stop) (none|\d{1,7}-\d{1,16}) (0|10|20|30|45|48|60)$/.exec(line)
        if(!m || !source)continue
        const event={at_s:Number(m[1]),name:m[2],fps:Number(m[4])}
        if(m[3]!=='none'){
            const [pid,ticks]=m[3].split('-').map(Number)
            if(!Number.isSafeInteger(ticks) || pid<1 || pid>4194304)continue
            event.pid=pid;event.start_ticks=ticks
        }
        out.events.push(event)
    }
    out.events=out.events.slice(-out.limit)
    return out
}
export async function collectRuntimeInfo(read,dir='',active=()=>true,budget=2500){
    const until=Date.now()+Math.max(0,Math.min(2500,budget)),out={schema:1,missing:[],failed:[],timeouts:[]}
    for(const [name,command,parse] of [['state',RUNTIME_STATE,parseRuntime],['helpers',receiptCommand(dir),parseReceipts],['helper_events',holdEventsCommand(dir),parseHoldEvents],['traces',TRACE_STATE,parseTraces]]){
        if(!command || !active() || Date.now()>=until){out.missing.push(name);continue}
        try{
            const remaining=Math.max(1,Math.min(until-Date.now(),name==='state'?600:name==='helpers'?800:600)),seconds=Math.max(1,Math.ceil(remaining/1000))
            const quoted="'"+command.replace(/'/g,"'\\''")+"'"
            const wrapped='if command -v timeout >/dev/null 2>&1; then timeout '+seconds+' /bin/sh -c '+quoted+'; else echo DIAG_UNAVAILABLE; fi 2>/dev/null | head -c 8193'
            const raw=await bounded(read(wrapped),remaining)
            if(!active()){out.missing.push(name);continue}
            if(typeof raw!=='string' || !raw.trim() || raw.length>8192){out.failed.push(name);continue}
            const marker={state:'RUNTIME110=1',helpers:'RECEIPTS110=1',helper_events:'EVENTS110=1',traces:'TRACE110=1'}[name]
            if(!raw.split('\n').includes(marker)){out.failed.push(name);continue}
            out[name]=parse(raw.replace(/\r/g,''))
            if(name==='state' && !out[name].boot_id)out.missing.push('boot_id')
            if(name==='traces' && !Object.keys(out[name].sources).length)out.missing.push('trace_sources')
            if(name==='traces' && out[name].sources.kernel_current && out[name].sources.kernel_current.read_ok===false)out.missing.push('kernel_log')
            if(name==='helper_events' && !out[name].sources.length)out.missing.push('hold_event_files')
        }catch(e){out[e && e.message==='timeout'?'timeouts':'failed'].push(name)}
    }
    if(out.state && out.helpers){
        for(const key of Object.keys(out.helpers.receipts)){
            const receipt=out.helpers.receipts[key]
            receipt.matches_process=receipt.pid===out.state.pid && receipt.start_ticks===out.state.start_ticks
            // Receipts have no boot ID in 1.0.9; a process match alone cannot prove same boot.
            receipt.boot_verified=false
        }
    }
    return out
}

// Audio diagnostics 1.1.3: fixed read-only sources, bounded shell and allowlist parser.
const AUDIO_LIMITS={budget_ms:2000,command_seconds:1,raw_bytes:49152,json_bytes:20000,cards:8,controls:64,controls_per_card:16,candidates:16,amps:8}
const AUDIO_GROUPS=['identity','cards','pcm','controls','app','owners','amplifiers','headphone','helper']
function audioText(value,max=120){
    const text=String(value||'').trim()
    if(!text || text.length>max || !/^[A-Za-z0-9 _.,:+/()@\[\]#=*-]+$/.test(text) || /(?:token|password|secret|authorization|bearer|ssid|serial|imei|account|PRIVATE|bluetooth|bluez|a2dp|hfp)|(?:^|[ _-])BT(?:$|[ _-])|[\w.+-]+@[\w.-]+|(?:[\da-f]{2}[:-]){5}[\da-f]{2}|\b[a-f\d]{24,}\b|\b\d{10,}\b/i.test(text))return null
    return text
}
function audioCodecLabel(value,max=120){
    const text=audioText(value,max)
    return text&&/(?:rockchip|rk[0-9]{3,4}|aw(?:883|882|873)[a-z0-9]*|rk81[0-9]|rt[0-9]{3,4}|es[0-9]{3,4}|tas[0-9a-z]+|tfa98[0-9a-z]*|codec|hifi|hdmi|spdif|i2s|pdm|dmic|analog|playback|speaker)/i.test(text)?text:null
}
export function audioDiagnosticsCommand(dir=''){
    const app=runtimeDir(dir)?[
        'D='+dir,
        'echo @APP',
        'for f in silent_mode sleep_mode; do if [ -f "$D/$f" ] && [ ! -L "$D/$f" ] && [ -r "$D/$f" ]; then v=$(head -c 8 "$D/$f"); case "$v" in 0|1) echo "$f=$v";; esac; fi; done',
        '[ ! -L /run/pen-speaker-control ] && [ -d /run/pen-speaker-control ] && {',
        'if [ -f /run/pen-speaker-control/enabled ] && [ ! -L /run/pen-speaker-control/enabled ]; then echo intent=1; elif [ ! -e /run/pen-speaker-control/enabled ] && [ ! -L /run/pen-speaker-control/enabled ]; then echo intent=0; fi',
        'echo @OWNERS',
        'for kind in holder watcher; do',
        ' f=/run/pen-speaker-control/$kind.pid; [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] || continue',
        ' read -r p birth extra < "$f"; case "$p:$birth" in *[!0-9:]*|:*|*:) continue;; esac',
        ' [ -z "$extra" ] && [ "$p" -gt 1 ] && [ "$p" -le 4194304 ] && [ "${#birth}" -le 16 ] || continue',
        ' matched=0; tick=; if [ -r /proc/$p/stat ]; then line=$(head -c 1024 /proc/$p/stat); rest=${line##*) }; set -- $rest; tick=${20}; fi',
        ' if [ "$tick" = "$birth" ] && [ -r /proc/$p/cmdline ]; then',
        '  args=$(head -c 1024 /proc/$p/cmdline | tr "\\000" "\\n")',
        '  case "$kind" in holder) expected=$(printf "%s\\n%s\\nhold" /lib/ld-linux-aarch64.so.1 "$D/assets/speaker-route");; watcher) expected=$(printf "%s\\n%s\\n__watch" /bin/sh "$D/assets/speaker-control.sh");; esac',
        '  [ "$args" != "$expected" ] || matched=1',
        ' fi',
        ' echo "$kind=$p,$birth,$matched"',
        'done; }',
        'echo @SNAPSHOT; if [ -f /run/pen-speaker-control/previous ] && [ ! -L /run/pen-speaker-control/previous ]; then echo present=1; fi',
        'echo @APP_END'
    ]:[]
    const script=[
        'export LC_ALL=C; echo AUDIO113=1',
        'echo @COMPAT; if [ -r /proc/device-tree/compatible ]; then head -c 2049 /proc/device-tree/compatible | tr "\\000" "\\n"; echo; echo @COMPAT_END; fi',
        'echo @MODEL; head -c 160 /proc/device-tree/model 2>/dev/null | tr "\\000" "\\n"; echo',
        'echo @BOARD; get_pcba_version 2>/dev/null | head -c 80; echo',
        'echo @KERNEL; uname -r 2>/dev/null | head -c 96; echo; echo @IDENTITY_END',
        'echo @CARDS; if [ -r /proc/asound/cards ]; then head -c 3072 /proc/asound/cards; echo; echo @CARDS_END; fi',
        'echo @PCM; if [ -r /proc/asound/pcm ]; then head -c 2048 /proc/asound/pcm; echo; echo @PCM_END; fi',
        'if command -v amixer >/dev/null 2>&1; then echo AMIXER=1; else echo AMIXER=0; fi',
        'total=0',
        'for c in 0 1 2 3 4 5 6 7; do',
        ' [ -d /proc/asound/card$c ] || [ -e /dev/snd/controlC$c ] || continue',
        ' echo @CARD=$c; echo ID=$(head -c 80 /proc/asound/card$c/id 2>/dev/null)',
        ' r=0; w=0; [ ! -r /dev/snd/controlC$c ] || r=1; [ ! -w /dev/snd/controlC$c ] || w=1; echo ACCESS=$r,$w',
        ' count=$((48-total)); [ "$count" -le 16 ] || count=16; echo @ENUM=$c',
        ' if [ "$count" -gt 0 ]; then amixer -c "$c" controls 2>/dev/null | head -n "$count" | head -c 3072; total=$((total+count)); fi; echo; echo @ENUM_END=$c',
        ' for name in aw_dev_0_switch "Playback Path"; do',
        '  echo "@CGET=$c,$name"; amixer -c "$c" cget "name=$name" 2>/dev/null | head -c 1024; echo; echo @CGET_END',
        ' done',
        'done',
        ...app,
        'echo @AMPS; n=0; scanned=0',
        // Only known amplifier DT compatibles; never arbitrary sysfs attributes or device names.
        'for f in /sys/bus/i2c/devices/*/of_node/compatible; do',
        ' scanned=$((scanned+1)); [ "$scanned" -le 32 ] || break; [ -r "$f" ] || continue; v=$(head -c 160 "$f" | tr "\\000" "\\n")',
        ' case "$v" in awinic,aw883*|awinic,aw882*|awinic,aw873*|ti,tas25*|ti,tas27*|nxp,tfa98*) ;; *) continue;; esac',
        ' n=$((n+1)); [ "$n" -le 8 ] || break; echo AMP=$n; printf "%s\\n" "$v"',
        ' driver=$(readlink "${f%/of_node/compatible}/driver" 2>/dev/null); echo "DRIVER=${driver##*/}"',
        'done; echo @AMPS_END',
        'echo @HP; for f in /sys/class/switch/h2w/state /sys/class/extcon/extcon0/state; do',
        ' [ -r "$f" ] || continue; head -c 128 "$f" 2>/dev/null; echo; done; echo @HP_END',
        'echo AUDIO113_END=1'
    ].join('\n')
    return 'if command -v timeout >/dev/null 2>&1; then timeout -s KILL 1 /bin/sh -c '+"'"+script.replace(/'/g,"'\\''")+"'"+'; else echo AUDIO113_NO_TIMEOUT=1; fi 2>/dev/null | head -c 49153'
}
function audioEmpty(){return {schema_version:1,read_only:true,complete:false,limits:{...AUDIO_LIMITS},coverage:{},missing:[],candidates:[],rejection_reasons:[],identity:{compatible:[],compatible_complete:false,model:null,board:null,kernel:null},cards:[],pcm:[],controls:[],app:{silent_mode:null,sleep_mode:null,runtime_intent:null,status:null,error:null},owners:[],amplifiers:[],headphone:{connected:null},snapshot:{present:null,conflict:null},helper:{available:null,version:null}}}
function audioReject(out,reason){if(!out.rejection_reasons.includes(reason))out.rejection_reasons.push(reason)}
function audioParse(raw,out){
    let section='',card=null,enumerated={},details={},current=null,compatBytes=0,compatInvalid=false,amp=null
    const ended=new Set()
    for(const line0 of raw.split('\n')){
        const line=line0.replace(/\r$/,'').trim()
        if(line.startsWith('@')){
            let m
            if((m=/^@CARD=([0-7])$/.exec(line))){card={index:Number(m[1]),id:null,readable:null,writable:null,enumeration:'missing'};if(out.cards.length<8&&!out.cards.some(c=>c.index===card.index))out.cards.push(card);section='card';continue}
            if((m=/^@ENUM=([0-7])$/.exec(line))){section='enum';enumerated[m[1]]=[];current=Number(m[1]);continue}
            if((m=/^@ENUM_END=([0-7])$/.exec(line))){ended.add('enum'+m[1]);section='';continue}
            if((m=/^@CGET=([0-7]),(aw_dev_0_switch|Playback Path)$/.exec(line))){section='cget';current={card:Number(m[1]),name:m[2],numid:null,type:null,count:null,access:null,locked:null,owner_pid:null,items:null,item_names:[],values:null,read_complete:false};details[m[1]+':'+m[2]]=current;continue}
            if(line==='@CGET_END'){if(section==='cget')current.read_complete=!!(current.type&&current.values!==null);section='';continue}
            if(/^@(COMPAT|MODEL|BOARD|KERNEL|CARDS|PCM|APP|OWNERS|AMPS|HP|SNAPSHOT)$/.test(line)){section=line.slice(1).toLowerCase();continue}
            if(/^@(COMPAT|IDENTITY|CARDS|PCM|APP|AMPS|HP)_END$/.test(line)){ended.add(line.slice(1,-4).toLowerCase());section='';continue}
            section='';continue
        }
        if(line==='AUDIO113_END=1'){out.complete=true;continue}
        if(/^AMIXER=[01]$/.test(line)){out.amixer_available=line==='AMIXER=1';continue}
        if(section==='compat'&&line){compatBytes+=line.length+1;if(/^[A-Za-z0-9][A-Za-z0-9,_.+-]{1,119}$/.test(line)&&audioText(line)&&compatBytes<=2048&&out.identity.compatible.length<128)out.identity.compatible.push(line);else compatInvalid=true}
        if(['model','board','kernel'].includes(section)&&line&&!out.identity[section])out.identity[section]=audioText(line,section==='model'?160:96)
        let m
        if(section==='card'&&card){
            if(line.startsWith('ID='))card.id=audioText(line.slice(3),80)
            if((m=/^ACCESS=([01]),([01])$/.exec(line))){card.readable=m[1]==='1';card.writable=m[2]==='1'}
        }
        if(section==='cards'&&(m=/^([0-7])\s+\[([^\]]+)\]\s*:\s*(.+)$/.exec(line))){const name=audioCodecLabel(m[3],160);if(name){if(!out.card_names)out.card_names=[];if(out.card_names.length<8)out.card_names.push({index:Number(m[1]),id:audioText(m[2],80),name})}}
        if(section==='pcm'&&(m=/^(0[0-7])-([0-9]{2}):\s*(.+?)\s*:\s*playback (\d{1,2})(?:\s*:\s*capture \d{1,2})?$/.exec(line))&&out.pcm.length<16){const name=audioCodecLabel(m[3],120);if(name)out.pcm.push({card:Number(m[1]),device:Number(m[2]),name,playback_substreams:Number(m[4])})}
        if(section==='enum'&&(m=/^numid=(\d{1,6}),iface=(MIXER|PCM|CARD),name='([^']{1,96})'(?:,index=(\d{1,3}))?$/.exec(line))){const name=audioText(m[3],96);if(name&&enumerated[current].length<17)enumerated[current].push({card:current,numid:Number(m[1]),iface:m[2],name,index:Number(m[4]||0)})}
        if(section==='cget'){
            if((m=/^numid=(\d{1,6}),iface=MIXER,name='([^']+)'$/.exec(line))&&m[2]===current.name)current.numid=Number(m[1])
            if((m=/^; type=(BOOLEAN|INTEGER|INTEGER64|ENUMERATED|BYTES|IEC958),access=([A-Za-z-]{1,16}),values=(\d{1,3})(?:,items=(\d{1,3}))?$/.exec(line))){current.type=m[1];current.access=m[2];current.count=Number(m[3]);current.items=m[4]?Number(m[4]):null;current.locked=m[2].includes('l')||m[2].includes('L')}
            if((m=/^; Item #(\d{1,3}) '([^']{1,48})'$/.exec(line))&&current.item_names.length<11){const name=audioText(m[2],48);if(name)current.item_names.push({index:Number(m[1]),name})}
            if((m=/^: values=((?:-?\d{1,9}|on|off)(?:,(?:-?\d{1,9}|on|off)){0,7})$/.exec(line)))current.values=m[1].split(',').filter(Boolean)
            // Do not expose another application's ALSA owner PID.
        }
        if(section==='app'&&(m=/^(silent_mode|sleep_mode|intent)=([01])$/.exec(line)))out.app[m[1]==='intent'?'runtime_intent':m[1]]=m[2]==='1'
        if(section==='snapshot'&&line==='present=1')out.snapshot.present=true
        if(section==='owners'&&(m=/^(holder|watcher)=(\d{1,7}),(\d{1,16}),([01])$/.exec(line))&&Number(m[2])>1&&Number(m[2])<=4194304&&Number.isSafeInteger(Number(m[3]))&&out.owners.length<2)out.owners.push({kind:m[1],pid:Number(m[2]),start_ticks:Number(m[3]),matches_process:m[4]==='1',boot_verified:false})
        if(section==='amps'){
            if(/^AMP=[1-8]$/.test(line)&&out.amplifiers.length<8){amp={compatible:[],driver:null};out.amplifiers.push(amp)}
            else if(amp&&/^(?:awinic,aw(?:883|882|873)|ti,tas(?:25|27)|nxp,tfa98)[\w.+-]*$/.test(line)&&audioText(line,160)){if(amp.compatible.length<8)amp.compatible.push(line)}
            else if(amp&&line.startsWith('DRIVER='))amp.driver=audioText(line.slice(7),64)
        }
        if(section==='hp'){
            if(/^[012]$/.test(line))out.headphone.connected=line!=='0'
            if((m=/^HEADPHONE=([01])$/.exec(line)))out.headphone.connected=m[1]==='1'
        }
    }
    if(compatBytes>2048||compatInvalid||!ended.has('compat'))out.identity.compatible_complete=false
    else out.identity.compatible_complete=out.identity.compatible.length>0
    for(const c of out.cards){
        const controls=enumerated[c.index]||[];c.enumeration=!ended.has('enum'+c.index)?'missing':out.amixer_available===false?'unavailable':controls.length>16?'truncated':controls.length?'read':'empty_or_denied'
        for(const control of controls.slice(0,16)){if(out.controls.length>=64)break;out.controls.push({...control,type:null,access:null,locked:null,values:null,...(details[c.index+':'+control.name]||{})})}
    }
    for(const d of Object.values(details)){
        if(!out.controls.some(c=>c.card===d.card&&c.name===d.name)&&d.type&&out.controls.length<64)out.controls.push(d)
        if(d.numid!==null||d.type){out.candidates.push({...d,discovery_only:true,trusted_supported:false,rejection_reasons:[]})}
    }
    out.controls=out.controls.filter((control,index,list)=>list.slice(0,index).filter(x=>x.card===control.card).length<16)
    if(!out.candidates.length)audioReject(out,'control_missing_or_unreadable')
    if(out.cards.some(c=>c.readable===false))audioReject(out,'access_denied')
    const first=out.identity.compatible[0],trustedAW=['rockchip,rk3562-y02-v10','rockchip,rk3562-y02-1-v10','rockchip,rk3566-almond-v2'].includes(first)
    out.identity.board_policy=trustedAW?'known_aw':first==='rockchip,rk3562-orange-v10'?'known_rk817':'unrecognized'
    if(out.identity.board_policy==='unrecognized'){audioReject(out,'unknown_board');audioReject(out,'not_selected_by_trusted_profile')}
    const amps=out.candidates.filter(c=>c.name==='aw_dev_0_switch')
    for(const c of out.candidates){
        const cardInfo=out.cards.find(x=>x.index===c.card)
        if(!out.identity.compatible_complete)c.rejection_reasons.push('identity_incomplete')
        if(out.identity.board_policy==='unrecognized')c.rejection_reasons.push('board_not_allowlisted')
        if(!c.read_complete||c.numid===null)c.rejection_reasons.push('control_read_incomplete')
        if(!cardInfo||!cardInfo.id)c.rejection_reasons.push('card_id_unavailable')
        if(!c.access||!c.access.includes('r')||!c.access.includes('w'))c.rejection_reasons.push('control_access_unverified')
        if(c.name==='aw_dev_0_switch'){
            if(!trustedAW)c.rejection_reasons.push('aw_board_not_allowlisted')
            if(cardInfo&&cardInfo.id!=='rockchipaw883xx')c.rejection_reasons.push('aw_card_id_mismatch')
            if(c.type!=='ENUMERATED'||c.count!==1||c.items!==2||c.item_names.length!==2||c.item_names[0].index!==0||c.item_names[0].name!=='Disable'||c.item_names[1].index!==1||c.item_names[1].name!=='Enable')c.rejection_reasons.push('aw_control_shape_mismatch')
            if(amps.length>1){c.rejection_reasons.push('multiple_amp_candidates');c.rejection_reasons.push('ambiguous')}
        }else{
            if(trustedAW)c.rejection_reasons.push('shared_route_forbidden_on_aw_board')
            c.rejection_reasons.push('native_route_validation_required')
        }
        if(c.locked===true)c.rejection_reasons.push('locked_owner_unverified')
        if(out.snapshot.present===true)c.rejection_reasons.push('snapshot_conflict_unverified')
        // Discovery cannot assert support: only the app's verified read-only native probe can do so.
        if(!c.rejection_reasons.length)c.rejection_reasons.push('native_validation_unavailable')
        c.evidence_matches_known_shape=c.rejection_reasons.length===1&&c.rejection_reasons[0]==='native_validation_unavailable'
        c.rejection_reasons.forEach(r=>audioReject(out,r))
    }
    for(const group of AUDIO_GROUPS)out.coverage[group]='missing'
    out.coverage.identity=out.identity.compatible_complete&&out.identity.kernel?'read':'partial'
    out.coverage.cards=ended.has('cards')?'read':'missing'
    out.coverage.pcm=ended.has('pcm')?'read':'missing'
    out.coverage.controls=out.cards.some(c=>c.enumeration==='read')?'partial':out.amixer_available===false?'unavailable':'missing'
    out.coverage.app=ended.has('app')&&(out.app.silent_mode!==null||out.app.sleep_mode!==null)?'partial':'missing'
    out.coverage.owners=ended.has('app')?'partial':'missing'
    out.coverage.amplifiers=ended.has('amps')?(out.amplifiers.length?'read':'empty_or_denied'):'missing'
    out.coverage.headphone=out.headphone.connected===null?'missing':'read'
    if(!out.complete)audioReject(out,'collection_partial')
}
function audioUiSnapshot(out,snapshot){
    // UI cache is explicitly separate from native observations and never establishes support.
    if(!snapshot||snapshot.source!=='ui_snapshot')return
    const value={source:'ui_snapshot',status:null,error:null}
    if(['ready','blocked','interrupted','unsupported','error'].includes(snapshot.status))value.status=snapshot.status
    const reasons=['unknown_board','not_selected_by_trusted_profile','control_missing','ambiguous','access_denied','locked','snapshot_conflict','unsupported','busy','route','command','permission','stopped','timeout']
    if(reasons.includes(snapshot.error))value.error=snapshot.error
    out.ui_snapshot=value
}
function audioFinish(out){
    for(const group of AUDIO_GROUPS){if(!out.coverage[group])out.coverage[group]='missing';if(out.coverage[group]!=='read'&&!out.missing.includes(group))out.missing.push(group)}
    const list=['controls','card_names','pcm','amplifiers','candidates']
    for(const key of list){
        while(utf8(JSON.stringify(out)).length>AUDIO_LIMITS.json_bytes&&out[key]&&out[key].length){
            out[key].pop();audioReject(out,'json_byte_limit');out.coverage[key==='card_names'?'cards':key]='truncated'
            if(!out.missing.includes(key))out.missing.push(key)
        }
    }
    return out
}
export function parseAudioDiagnostics(raw,uiSnapshot){
    const out=audioEmpty()
    if(typeof raw==='string'&&raw.split('\n').includes('AUDIO113=1')){
        audioParse(raw.slice(0,AUDIO_LIMITS.raw_bytes),out)
        if(raw.length>AUDIO_LIMITS.raw_bytes)audioReject(out,'raw_byte_limit')
    }else audioReject(out,typeof raw==='string'&&raw.includes('AUDIO113_NO_TIMEOUT=1')?'timeout_tool_unavailable':'collector_unavailable')
    audioUiSnapshot(out,uiSnapshot)
    return audioFinish(out)
}
export async function collectAudioInfo(read,dir='',active=()=>true,budget=2000,options={}){
    let out=audioEmpty()
    const started=Date.now(),remaining=Math.min(AUDIO_LIMITS.budget_ms,Math.max(0,budget))
    try{
        if(!active()){audioReject(out,'cancelled');return out}
        // Whole-second POSIX timeout needs at least 1s, leaving 100ms for parsing and cancellation.
        if(remaining<1100){audioReject(out,'budget_unavailable');return out}
        const raw=await bounded(read(audioDiagnosticsCommand(dir)),remaining)
        if(!active()){audioReject(out,'cancelled');return out}
        out=parseAudioDiagnostics(raw,options.uiSnapshot)
    }catch(e){audioReject(out,e&&e.message==='timeout'?'timeout':'collector_unavailable')}
    finally{out.duration_ms=Math.max(0,Date.now()-started);audioFinish(out)}
    return out
}

// Upload-only system enhancement diagnostics. Never prepares helpers or changes a setting.
const ENHANCEMENT_LIMITS={budget_ms:2500,command_seconds:2,raw_bytes:49152,json_bytes:65536,nodes:24,script_bytes:32768}
export function enhancementDiagnosticsCommand(dir=''){
 const valid=runtimeDir(dir),q=s=>"'"+s.replace(/'/g,"'\\''")+"'"
 const app=valid?`D=${q(dir)}
for n in sleep_mode sleep_seen pen_tip_mode pen_tip_seen; do
 [ -f "$D/$n" ] && [ ! -L "$D/$n" ] || continue
 v=$(head -c 8 "$D/$n");case "$v" in 0|1) echo "$n=$v";;esac
done
for n in awake-boot.sh pen-tip-boot.sh; do
 if [ -L "$D/$n" ];then echo "$n=symlink";elif [ -x "$D/$n" ];then echo "$n=executable";elif [ -f "$D/$n" ];then echo "$n=non-executable";else echo "$n=missing";fi
done
for n in power/service.status power/cleanup.receipt power/user.intent pen-tip/guard.receipt awake-boot.log; do
 echo "@RECEIPT=$n"
 [ ! -L "$D/$n" ] && [ -f "$D/$n" ] && head -c 2048 "$D/$n" 2>/dev/null
 echo
done`:''
 const script=`echo ENHANCEMENT115=1
echo @GROUP=identity
get_pcba_version 2>/dev/null
uname -r
cat /proc/device-tree/compatible 2>/dev/null | tr '\\000' ' '; echo
echo @GROUP=app
${app}
echo @GROUP=screen
for f in /tmp/.screen_state /tmp/.weston_drm.conf /tmp/screen_status /sys/class/backlight/backlight/bl_power /sys/class/backlight/backlight/brightness /sys/class/backlight/backlight/actual_brightness /sys/kernel/gsensor/wake_enable /sys/kernel/gsensor/report_active; do
 echo PATH=$f
 head -c 96 "$f" 2>/dev/null;echo
done
echo @GROUP=input
head -c 12288 /proc/bus/input/devices 2>/dev/null | grep -E '^(I:|N: Name=|H: Handlers=|B: (EV|KEY|REL|ABS|MSC|SW)=|$)'
for p in $(pidof input-event-daemon 2>/dev/null);do
 echo DAEMON=$p
 head -c 1024 /proc/$p/stat 2>/dev/null;echo
 readlink /proc/$p/exe 2>/dev/null
 for f in /proc/$p/fd/*;do t=$(readlink "$f");case "$t" in /dev/input/*|/tmp/.screen_state) echo FD=$t;;esac;done
done
echo @GROUP=mounts
if [ -r /proc/self/mountinfo ];then
 while IFS= read -r row;do case "$row" in *' /usr/bin/system_sleep_wakeup '*|*' /etc/input-event-daemon.conf '*) echo "$row";;esac;done < /proc/self/mountinfo
fi
for n in sleep config handler;do
 case "$n" in sleep) f=/usr/bin/system_sleep_wakeup;;config) f=/etc/input-event-daemon.conf;;handler) f=/usr/bin/input-event-handle;;esac
 echo @SCRIPT=$n
 if [ -f "$f" ];then wc -c < "$f";sha256sum "$f" 2>/dev/null;head -c ${ENHANCEMENT_LIMITS.script_bytes} "$f" 2>/dev/null;echo;else echo MISSING=1;fi
done
for group in awake-status awake-probe tip-status tip-probe; do
 echo "@GROUP=$group"
 case "$group" in awake-*) helper=awake-helper;root=power;;tip-*) helper=pen-tip-guard;root=pen-tip;;esac
 case "$group" in *status) action=status;;*) action=probe;;esac
 if [ -x "$D/assets/$helper" ] && [ ! -L "$D/assets/$helper" ] && [ -d "$D/$root" ] && [ ! -L "$D/$root" ]; then
  timeout 1 "$D/assets/$helper" "$action" "$D/$root" 2>/dev/null
  echo HELPER_RC=$?
 else echo HELPER_MISSING=1;fi
done

echo ENHANCEMENT115_END=1`
 return 'if command -v timeout >/dev/null 2>&1; then timeout '+ENHANCEMENT_LIMITS.command_seconds+' sh -c '+q(script)+' 2>/dev/null | head -c '+ENHANCEMENT_LIMITS.raw_bytes+'; else echo ENHANCEMENT115_NO_TIMEOUT=1; fi'
}
function enhancementEmpty(){return {schema_version:1,read_only:true,complete:false,limits:{...ENHANCEMENT_LIMITS},missing:[],identity:[],settings:{},boot:{},native:{},receipts:{},screen:{},input:{nodes:[],daemons:[]},mounts:[],scripts:{},ui_snapshot:null}}
function enhancementSafeText(s,n=512){return technical(s,n)}
function enhancementReason(out,r){if(!out.missing.includes(r))out.missing.push(r)}
export function parseEnhancementDiagnostics(raw,snapshot){
 const out=enhancementEmpty();let group='',node=null,daemon=null,screenPath='',nativeText=[]
 function flush(){
  if(['awake-status','awake-probe','tip-status','tip-probe'].includes(group)){
   const item={available:!nativeText.includes('HELPER_MISSING=1'),result:null,exit_code:null}
   for(const line of nativeText){
    if(/^HELPER_RC=\d+$/.test(line))item.exit_code=Number(line.slice(10))
    if(line[0]!=='{')continue
    try{const r=JSON.parse(line),v={};for(const k of ['ok','protected','user','assist','enabled','available'])if(typeof r[k]==='boolean')v[k]=r[k]
     for(const k of ['profile','reason','screen','state'])if(typeof r[k]==='string')v[k]=enhancementSafeText(r[k],96)
     if(Number.isInteger(r.service_pid)&&r.service_pid>1)v.service_pid=r.service_pid
     if(typeof v.ok==='boolean')item.result=v
    }catch(_){}
   }
   if(!item.result)enhancementReason(out,group+'-unavailable');out.native[group]=item
  }
  nativeText=[]
 }
 if(typeof raw==='string')raw=raw.replace(/\r\n?/g,'\n')
 if(typeof raw!=='string'||!raw.startsWith('ENHANCEMENT115=1\n')){enhancementReason(out,String(raw).includes('NO_TIMEOUT')?'timeout-tool-unavailable':'collector-unavailable');return out}
 if(raw.length>ENHANCEMENT_LIMITS.raw_bytes)enhancementReason(out,'raw-byte-limit')
 const lines=raw.slice(0,ENHANCEMENT_LIMITS.raw_bytes).split('\n')
 for(let i=0;i<lines.length;i++){
  let line=lines[i],m
  if(line==='ENHANCEMENT115_END=1'){flush();group='';out.complete=true;continue}
  if((m=/^@GROUP=(.+)$/.exec(line))){flush();group=m[1];node=null;daemon=null;continue}
  if((m=/^@RECEIPT=(.+)$/.exec(line))){flush();group='receipt';const key=m[1];const body=[];while(i+1<lines.length&&!/^@|^ENHANCEMENT115_END/.test(lines[i+1]))body.push(lines[++i]);
   if(['power/service.status','power/cleanup.receipt','power/user.intent','pen-tip/guard.receipt','awake-boot.log'].includes(key))out.receipts[key]=body.filter(Boolean).slice(0,30).map(x=>enhancementSafeText(x,512));continue}
  if((m=/^@SCRIPT=(sleep|config|handler)$/.exec(line))){flush();group='script';const key=m[1],body=[];while(i+1<lines.length&&!/^@GROUP=|^@SCRIPT=|^ENHANCEMENT115_END/.test(lines[i+1]))body.push(lines[++i]);
   const size=/^\s*(\d+)\s*$/.exec(body[0]||''),hash=/^([a-f0-9]{64})\s/.exec(body[1]||'');const text=body.slice(2).join('\n');out.scripts[key]={bytes:size?Number(size[1]):null,sha256:hash?hash[1]:null,text:text.split('\n').slice(0,900).map(x=>enhancementSafeText(x,1024)).join('\n'),truncated:!!(size&&Number(size[1])>ENHANCEMENT_LIMITS.script_bytes)};continue}
  if(['awake-status','awake-probe','tip-status','tip-probe'].includes(group)){nativeText.push(line);continue}
  if(group==='identity'&&line.trim())out.identity.push(enhancementSafeText(line,256))
  if(group==='app'&&(m=/^(sleep_mode|sleep_seen|pen_tip_mode|pen_tip_seen)=([01])$/.exec(line)))out.settings[m[1]]=m[2]==='1'
  if(group==='app'&&(m=/^(awake-boot.sh|pen-tip-boot.sh)=(missing|symlink|executable|non-executable)$/.exec(line)))out.boot[m[1]]=m[2]
  if(group==='screen'){if(line.startsWith('PATH=')){screenPath=line.slice(5);out.screen[screenPath]=null}else if(screenPath&&line.trim())out.screen[screenPath]=enhancementSafeText(line,96)}
  if(group==='input'){
   if((m=/^N: Name="(.*)"$/.exec(line))){if(out.input.nodes.length<ENHANCEMENT_LIMITS.nodes){node={name:enhancementSafeText(m[1],96),handlers:'',ev:'',key:'',abs:'',sw:''};out.input.nodes.push(node)}else node=null}
   if(node&&(m=/^H: Handlers=(.*)$/.exec(line)))node.handlers=enhancementSafeText(m[1],128)
   if(node&&(m=/^B: (EV|KEY|ABS|SW)=([0-9a-f ]+)$/i.exec(line)))node[m[1].toLowerCase()]=m[2].slice(0,256)
   if((m=/^DAEMON=(\d+)$/.exec(line))){daemon={pid:Number(m[1]),state:null,start_ticks:null,executable:null,listeners:[]};out.input.daemons.push(daemon);node=null}
   if(daemon&&(m=/^\d+ \(.*\) ([A-Zt]) (.+)$/.exec(line))){const f=m[2].split(' ');daemon.state=m[1];if(/^\d+$/.test(f[18]||''))daemon.start_ticks=Number(f[18])}
   if(daemon&&line.startsWith('/usr/'))daemon.executable=enhancementSafeText(line,128)
   if(daemon&&/^FD=\/(dev\/input\/|tmp\/\.screen_state)/.test(line))daemon.listeners.push(enhancementSafeText(line.slice(3),128))
  }
  if(group==='mounts'&&line.trim())out.mounts.push(enhancementSafeText(line,768))
 }
 flush()
 if(snapshot&&snapshot.source==='ui_snapshot'){
  out.ui_snapshot={source:'ui_snapshot'}
  for(const name of ['sleep','pen_tip']){const x=snapshot[name];if(!x||typeof x!=='object')continue;const v={};for(const k of ['enabled','available'])if(typeof x[k]==='boolean')v[k]=x[k];if(typeof x.state==='string')v.state=enhancementSafeText(x.state,48);out.ui_snapshot[name]=v}
 }
 if(!out.complete)enhancementReason(out,'collection-partial')
 for(const n of ['sleep','config','handler'])if(!out.scripts[n]?.sha256)enhancementReason(out,n+'-evidence-unavailable')
 while(utf8(JSON.stringify(out)).length>ENHANCEMENT_LIMITS.json_bytes){const n=['sleep','handler','config'].find(k=>out.scripts[k]?.text);if(!n)break;out.scripts[n].text='';out.scripts[n].truncated=true;enhancementReason(out,'json-byte-limit')}
 return out
}
export async function collectEnhancementInfo(read,dir='',active=()=>true,budget=2500,snapshot){
 const started=Date.now(),remaining=Math.min(ENHANCEMENT_LIMITS.budget_ms,Math.max(0,budget));let out=enhancementEmpty()
 try{
  if(!active()){enhancementReason(out,'cancelled');return out}
  if(remaining<2200){enhancementReason(out,'budget-unavailable');return out}
  const raw=await bounded(read(enhancementDiagnosticsCommand(dir)),remaining)
  if(!active()){enhancementReason(out,'cancelled');return out}
  out=parseEnhancementDiagnostics(raw,snapshot)
 }catch(e){enhancementReason(out,e?.message==='timeout'?'timeout':'collector-unavailable')}
 finally{out.duration_ms=Math.max(0,Date.now()-started)}
 return out
}

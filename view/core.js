import aboutIconImg from '../../../images/about_icon.png'
import { collectInfo, hmacSha256, toHex, utf8, probeFps } from '../../lib/report.js'

const APP_VERSION = '__VERSION__'
const RELEASE = '2026-12-19'
const LEVELS = [60,48,45,30,20,10]
const HINT = '上传前可补充说明或取消'
const UNAVAILABLE = '设备未接受调帧请求。可以在工具中上传诊断信息。'
const HOST = 'https://log.676767767.xyz'
const RESOLVE = '--resolve log.676767767.xyz:443:45.158.230.37'
const SOCKET = '/var/run/miniapp-dbg.socket'
const TARGET = 'http://localhost/setRenderConfig'
const MODES = [{id:'auto',name:'自动识别',tip:'根据设备方向调整'}, {id:'landscape',name:'横屏模式',tip:'左右滑动，适合词典笔'}, {id:'portrait',name:'竖屏模式',tip:'上下滑动，适合长屏设备'}]
const CONFIRM = {
    clean:['清理旧日志？','仅清理已轮转的 YD_PEN_APP 日志，保留当前日志和其他应用文件。'],
    reboot:['重启设备？','未保存的内容可能丢失。确认后立即重启。'],
    poweroff:['关闭设备？','确认后立即关机，需按电源键重新开机。'],
    extreme:['开启极致模式？','让列表滚动、切页和高帧动画更流畅，减少掉帧。亮屏时请求 GPU 最高可用频率，耗电和发热会增加。息屏或过热时暂时降频。重启后是否应用由总开关控制。'],
    reset:['还原运行设置？','关闭开机保持设置和极致模式，恢复 30 FPS。保留机型、布局和公告记录。']
}

// Bridge 的绑定依赖页面作用域。空输出不表示成功。
async function sh(cmd) {
    try {
        const r = await require('bridge').Shell.execAsync(cmd)
        return String((r && r.output) || '').trim()
    } catch (_) { return '' }
}
function dataPath() {
    let dir = typeof $dataDir !== 'undefined' && $dataDir ? String($dataDir) : ''
    if (!dir && typeof $workspace !== 'undefined' && $workspace) dir = String($workspace).replace(/\/+$/, '').replace(/\/[ab]$/, '') + '/data'
    if (!dir && typeof $appid !== 'undefined' && String($appid)==='8001910000000099') dir='/userdata/miniapp/data/mini_app/pkg/8001910000000099/data'
    dir = dir.replace(/\/{2,}/g,'/').replace(/\/+$/, '')
    return /^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir) ? dir : ''
}
function quote(text) { return "'" + String(text).replace(/'/g, "'\\''") + "'" }
async function save(dir, file, text) {
    if (!dir || !['target_fps','ann_seen','layout_mode','model_mode','extreme_mode','upload.json'].includes(file)) return false
    const path = dir + '/' + file
    const tmp = path + '.new.' + Date.now()
    return await sh('umask 077; mkdir -p '+dir+' && [ ! -d '+path+' ] && (set -C; printf %s ' + quote(text) + ' > ' + tmp + ') && mv -f ' + tmp + ' ' + path + ' && echo SAVED') === 'SAVED'
}
async function load(dir, file) { return dir ? sh('cat ' + dir + '/' + file + ' 2>/dev/null') : '' }
let _fpsctl = undefined
const MODEL_MODES=['auto','A','B','C']
function detectModel(board,dtModel){
    for(const text of [board,dtModel]){
        const m=String(text||'')
        if(/Almond|Cherry|RK3566|\b(?:P5|X3S)\b/i.test(m))return 'C'
        if(/Melon|Olive|(?:^|\W|_)(?:P6|X6P(?:ro)?)(?:$|\W|_)/i.test(m))return 'B'
        if(/(?:^|\W|_)(?:Y02|Y03|Y07|Y16|Orange|X7(?:Pro)?|Space ?X)(?:$|\W|_)/i.test(m))return 'A'
    }
    return '未知'
}
function effectiveModel(mode,detected){
    if(!mode || mode==='auto')return detected
    return mode
}
function modelClass(p){return effectiveModel(p.modelMode,p.autoClass)}
function nativeClass(cls){return cls==='B'||cls==='C'}
function fpsctl() {
    if (_fpsctl !== undefined) return _fpsctl
    try {
        const m = require('fpsctl')
        _fpsctl = m && typeof m.setFps === 'function' ? m : null
    } catch (_) { _fpsctl = null }
    return _fpsctl
}
function probeNativeFps() {
    const m = fpsctl()
    if (!m || typeof m.probe !== 'function') return null
    try {
        const r = JSON.parse(m.probe())
        return r && r.ok===true && Number.isInteger(r.fps) && r.fps>0 && r.fps<=240 ? r : null
    } catch (_) { return null }
}
function setNativeFps(f) {
    const m = fpsctl()
    if (!m) return false
    try {
        const r = JSON.parse(m.setFps(f))
        return !!(r && r.ok===true && r.fps===f)
    } catch (_) { return false }
}
async function setLevel(f,cls='A') {
    if (!LEVELS.includes(f)) return false
    if (nativeClass(cls)) {
        if (!probeNativeFps() || !setNativeFps(f)) return false
        const actual=probeNativeFps()
        return !!actual && actual.fps===f
    }
    // 未知设备保留旧版热调接口，避免猜测原生布局。
    const payload = JSON.stringify({key:'max_fps', value:String(f)})
    const r = await sh('curl -s -m 3 --unix-socket ' + SOCKET + " -X POST -H 'Content-Type: application/json' -d " + quote(payload) + ' ' + TARGET)
    try { return JSON.parse(r).ret===0 } catch (_) { return false }
}
function readScreen(raw) {
    let s
    try { s = JSON.parse(raw).screen } catch (_) {}
    if (!s) {
        const part = (raw.match(/"screen"\s*:\s*\{[^}]*\}/) || [''])[0]
        s = {}
        for (const k of ['width','height','direction','fps_max']) s[k] = (part.match(new RegExp('"'+k+'"\\s*:\\s*"?(\\d+)')) || [])[1]
    }
    const valid = v => Number.isInteger(+v) && +v >= 200 && +v <= 8192
    return {w:valid(s.width)? +s.width :936, h:valid(s.height)? +s.height :280, direction:Number(s.direction)||0, fps:LEVELS.includes(+s.fps_max)? +s.fps_max :30}
}
const MONITOR = 'for i in 0 1 2 3 4 5 6 7; do f=/sys/devices/system/cpu/cpu$i/cpufreq/scaling_cur_freq; if [ -r "$f" ]; then read v < "$f" && echo C$i=$v; fi; done; for k in capacity temp voltage_now current_now; do f=/sys/class/power_supply/battery/$k; if [ -r "$f" ]; then read v < "$f" && echo $k=$v; fi; done; g=; n=0; for f in /sys/class/devfreq/*gpu*/cur_freq; do if [ -r "$f" ]; then read v < "$f" || continue; g=$v; n=$((n+1)); fi; done; if [ "$n" = 1 ]; then echo GPU=$g; else for f in /sys/kernel/debug/clk/clk_gpu/clk_rate /sys/kernel/debug/clk/clk_gpu_pre/clk_rate; do if [ -r "$f" ]; then read v < "$f" || continue; case "$v" in ""|*[!0-9]*) continue;; esac; [ "$v" -gt 0 ] && { echo GPU=$v; break; }; fi; done; fi'
function readings(raw) {
    let gpu='–'
    const cores = [], b = {capacity:'–',temp:'–',voltage:'–',current:'–'}
    for (const line of raw.split('\n')) {
        const m = /^(C[0-7]|GPU|capacity|temp|voltage_now|current_now)=(-?\d+)$/.exec(line.trim())
        if (!m) continue
        const k=m[1], n=Number(m[2])
        if (k[0]==='C' && n>0) cores.push({id:k[1],ghz:(n/1e6).toFixed(2)})
        if (k==='GPU' && n>=1000000 && n<=5000000000) gpu=String(Math.round(n/1e6))
        if (k==='capacity' && n>=0 && n<=100) b.capacity=n
        if (k==='temp') b.temp=Math.round(n/10)
        if (k==='voltage_now') b.voltage=(n/1e6).toFixed(2)
        if (k==='current_now') b.current=Math.round(n/1000)
    }
    return {cores,b,gpu}
}
function sizeText(kb) { return kb >= 1024 ? (kb/1024).toFixed(1)+' MB' : kb+' KB' }
const LOG_FILES = 'for f in /userdata/applog/YD_PEN_APP.log.[0-9]*; do [ -f "$f" ] && [ ! -L "$f" ] || continue; case "${f##*/YD_PEN_APP.log.}" in *[!0-9]*) continue;; esac; '
async function logKB() {
    const r = await sh('[ -d /userdata/applog ] || exit 1; '+LOG_FILES+'du -k "$f" || exit 1; done; echo END')
    if (!r.endsWith('END')) return null
    return r.split('\n').reduce((t,s)=> t + (parseInt(s,10)||0),0)
}

// Count completed output repaints with new damage. Ignore idle-loop vblanks.
const MOTION_SAMPLE=`
if [ -S /var/run/wayland-0 ] && command -v timeout >/dev/null && command -v weston-debug >/dev/null; then
    XDG_RUNTIME_DIR=/var/run WAYLAND_DISPLAY=wayland-0 timeout 1 weston-debug timeline 2>/dev/null | awk '
    /core_repaint_begin/ {damage=0}
    /core_flush_damage/ {damage=1}
    /core_repaint_posted/ {posted=damage;damage=0}
    /core_repaint_finished/ && posted {
        posted=0
        if (!index($0,"vblank")) next
        sub(/^.*vblank[^0-9]*/,"");gsub(/[^0-9]+/," ");t=$1*1000+$2/1000000
        if(t<=last) next
        if(!n) first=t
        last=t;n++
    }
    END{if(n>=4 && last-first>250)printf "V=%.3f\\n",(last-first)/(n-1)}'
fi
for f in /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq; do if [ -r "$f" ];then read -r c < "$f";echo CPU=$c;fi;done
for f in /sys/class/devfreq/*gpu*/cur_freq; do if [ -r "$f" ];then read -r g < "$f";echo GPU=$g;break;fi;done
if [ -r /sys/class/thermal/thermal_zone0/temp ];then read -r t < /sys/class/thermal/thermal_zone0/temp;echo TEMP=$t;fi`
function parseMotionSample(raw){
    const v={},stats=[]
    for(const line of raw.split('\n')){const m=/^(V|CPU|GPU|TEMP)=(\d+(?:\.\d+)?)$/.exec(line.trim());if(m)v[m[1]]=+m[2]}
    if(v.CPU)stats.push('CPU '+Math.round(v.CPU/1000)+' MHz')
    if(v.GPU)stats.push('GPU '+Math.round(v.GPU/1e6)+' MHz')
    if(v.TEMP>0 && v.TEMP<120000)stats.push(Math.round(v.TEMP/1000)+'℃')
    const rate=v.V>4 && v.V<=500?'上屏 '+(1000/v.V).toFixed(1)+' 次/秒 · '+v.V.toFixed(1)+' ms':''
    return {rate,stats:stats.join('  ')||'暂无性能读数'}
}

import uiToolsImg from '../../../images/ui-tools.png'
import uiKeepImg from '../../../images/ui-keep.png'
import uiDialImg from '../../../images/ui-dial.png'
import uiLayoutImg from '../../../images/ui-layout.png'
import uiModelImg from '../../../images/ui-model.png'
import uiLabImg from '../../../images/ui-lab.png'
import uiGaugeImg from '../../../images/ui-gauge.png'
import uiOrbitImg from '../../../images/ui-orbit.png'
import statusTouchOffImg from '../../../images/status-touch-off.png'
import statusTouchOnImg from '../../../images/status-touch-on.png'
import touchGainOffImg from '../../../images/touch-gain-off.png'
import touchGainOnImg from '../../../images/touch-gain-on.png'
import aboutIconImg from '../../../images/about_icon.png'
import speakerMutedImg from '../../../images/speaker-muted.png'
import speakerOpenImg from '../../../images/speaker-open.png'
import sleepSunOnImg from '../../../images/sleep-moon-on.png'
import sleepSunOffImg from '../../../images/sleep-moon-off.png'
import penTipOffImg from '../../../images/pen-tip-off.png'
import penTipOnImg from '../../../images/pen-tip-on.png'
import enhancementChevronImg from '../../../images/enhancement-chevron.png'
import statusSpeakerOffImg from '../../../images/status-speaker-off.png'
import statusSpeakerOnImg from '../../../images/status-speaker-on.png'
import statusSleepOffImg from '../../../images/status-sleep-off.png'
import statusSleepOnImg from '../../../images/status-sleep-on.png'
import statusTipOffImg from '../../../images/status-tip-off.png'
import statusTipOnImg from '../../../images/status-tip-on.png'
import { prepareUploadBytes, sha256Async, hmacSha256Async } from '../../lib/upload-work.js'
import { collectEvidenceInfo, fitEvidenceUpload } from '../../lib/evidence.js'
import { collectInfo, sha256, hmacSha256, toHex, utf8, probeFps } from '../../lib/report.js'

const APP_VERSION = '__VERSION__'
const RELEASE = '2027-01-04'
const LEVELS = [60,50,40,30,20,10]
const SUPPORTED_LEVELS = [10,20,30,40,45,48,50,60]
const DESKTOP_RELOAD_WARNING = '请不要在单次开机生命周期内频繁使用该功能，若重载桌面超过6次，将会引发词典笔整机重启'
const HINT = '上传前可补充说明或取消'
const UNAVAILABLE = '设备未接受调帧请求。可以在工具中上传诊断信息。'
const HOST = 'https://log.676767767.xyz'
const RESOLVE = '--resolve log.676767767.xyz:443:45.158.230.37'
const SOCKET = '/var/run/miniapp-dbg.socket'
const TARGET = 'http://localhost/setRenderConfig'
const MODES = [{id:'auto',name:'自动识别',tip:'根据设备方向调整'}, {id:'landscape',name:'横屏模式',tip:'左右滑动，适合词典笔'}, {id:'portrait',name:'竖屏模式',tip:'上下滑动，适合长屏设备'}]
const CONFIRM = {
    reboot:['重启设备？','未保存的内容可能丢失。确认后立即重启。'],
    softReboot:['重载桌面？','软重启会重载词典笔桌面，但不会引起整机重启，如果您不知道它的用途，请不要使用该功能'],
    poweroff:['关闭设备？','确认后立即关机，需按电源键重新开机。'],
    extreme:['开启极致模式？','让列表滚动、切页和高帧动画更流畅，减少掉帧。亮屏时请求 GPU 最高可用频率，耗电和发热会增加。息屏或过热时暂时降频。重启后是否应用由总开关控制。'],
    reset:['全部还原？','此会抹除笔上调度APP对于词典笔的所有修改或者是调整，若您需要卸载笔上调度APP，请使用该功能，否则可能留下系统隐患。还原会解除系统保活并恢复原厂休眠策略，同时解除无声模式，扬声器可能立即发声。']
}

// Bridge 的绑定依赖页面作用域。空输出不表示成功。
async function sh(cmd) {
    try {
        const r = await require('bridge').Shell.execAsync(cmd)
        return String((r && r.output) || '').trim()
    } catch (_) { return '' }
}
function dataPath() {
    const candidates=[]
    if(typeof $dataDir!=='undefined'&&$dataDir)candidates.push(String($dataDir))
    if(typeof $workspace!=='undefined'&&$workspace){const workspace=String($workspace).replace(/\/+/g,'/').replace(/\/+$/,'');if(/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/[ab]$/.test(workspace))candidates.push(workspace.replace(/\/[ab]$/,'')+'/data')}
    if(!candidates.length&&typeof $appid!=='undefined'&&String($appid)==='8001910000000099')candidates.push('/userdata/miniapp/data/mini_app/pkg/8001910000000099/data')
    for(const candidate of candidates){const dir=candidate.replace(/\/{2,}/g,'/').replace(/\/+$/,'');if(/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir))return dir}
    return ''
}
function quote(text) { return "'" + String(text).replace(/'/g, "'\\''") + "'" }
async function save(dir, file, text) {
    if (!dir || !['target_fps','ann_seen','layout_mode','model_mode','model_route_v110','extreme_mode','silent_mode','silent_seen','sleep_mode','sleep_seen','pen_tip_mode','pen_tip_seen','touch_gain_seen','touch_gain_mode','touch_gain_factor','touch-boot.sh','reset.pending','upload.json'].includes(file)) return false
    const path = dir + '/' + file
    const tmp = path + '.new.' + Date.now()
    return await sh('umask 077; mkdir -p '+dir+' && [ ! -d '+path+' ] && [ ! -L '+path+' ] && (set -C; printf %s ' + quote(text) + ' > ' + tmp + ') && mv -f ' + tmp + ' ' + path + ' && echo SAVED') === 'SAVED'
}
async function load(dir, file) { return dir ? sh('cat ' + dir + '/' + file + ' 2>/dev/null || true') : '' }
let _fpsctl = undefined
const MODEL_MODES=['auto','A','B','C','D']
const D_CLASS_NAME='暂不支持类'
const D_CLASS_DESCRIPTION='因为特殊原因暂时无法适配的设备，等待开发者适配'
function detectModel(board,dtModel){
    if([board,dtModel].some(text=>/Cherry|(?:^|\W|_)X3S(?:$|\W|_)/i.test(String(text||''))))return 'D'
    for(const text of [board,dtModel]){
        const m=String(text||'')
        if(/Almond|RK3566|\bP5\b/i.test(m))return 'C'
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
// Automatic routes require a known native layout. The existing delayed model
// warning is also the user's explicit authorization to override that route.
const NATIVE_FALCON_MD5 = {
    Almond_V0: '1605307879cae1d5038e9289e3231302',
    RK3562_Melon_V0: 'e0f4427dcb628ff5b775b30e9edfda91',
    RK3562_Olive_V0: '1250150b0a37b111b33bc6c1bd8a798f'
}
// Stable .rodata/.eh_frame/.text/.plt region [0x720,0x1220). Falcon's
// installer rewrites SONAME/dynstr; whole-file MD5 cannot identify installed libs.
const FPSCTL_CODE_MD5 = '58405d5e55a0c65bd5d59cbf36c58736'
const NATIVE_UNSUPPORTED = '当前固件的原生调帧布局尚未验证，已停用调帧和自动恢复以保护桌面。可上传诊断信息；X3S 尚无本版实机验证。'
const SILENT_UNSUPPORTED = '未找到已适配且唯一可控的板载扬声器线路，未更改设备音频状态。'
const SILENT_WARNING = '无声模式会禁用词典笔的板载扬声器：即使误触把音量调高，也不会从扬声器放出声音；蓝牙和有线耳机链路仍按原系统输出，只处理板载扬声器。开启后设置会永久保存，并可随开机保持设置自动恢复。'
const SLEEP_WARNING = '禁用原厂系统休眠后，设备仍按原设置自动降暗和息屏，电源键、Home和笔头唤醒继续由原厂处理；本功能只阻止已适配固件在息屏后的自动深睡及其断网、蓝牙下电和关机流程，让后台服务继续运行。适合音乐播放、蓝牙耳机和远程协助。选择会保存并在开机后恢复，关闭后解除本应用的深睡门控。'
const SLEEP_WARNING_RED = '发现异常请关闭功能，恢复原厂策略，并建议上传运行日志。'
const SILENT_WARNING_RED = '仍然存在部分未经测试的设备，在用于正式场景前，强烈建议您确认该功能是否能够正常工作，以免造成不必要的损失'
let _nativeSafety = {ready:false,allowed:false,blocked:true,cls:'未知',board:'',falconMd5:'',reason:'uninitialized',message:'尚未完成设备与引擎身份检查。'}
let _nativeEpoch = 0
let _automaticNativeSafety = null
function nativeSafety(){return Object.assign({},_nativeSafety)}
// Called after the existing delayed mismatch confirmation, or when restoring a
// previously confirmed saved mode. It never probes or loads a native module.
function authorizeModelOverride(mode){
    if(!_automaticNativeSafety || !_automaticNativeSafety.ready || !MODEL_MODES.includes(mode))return nativeSafety()
    const base=_automaticNativeSafety
    _fpsctl=undefined
    if(mode==='auto' || mode===base.cls){
        _nativeSafety=Object.assign({},base)
    }else if(mode==='D'){
        _nativeSafety=Object.assign({},base,{allowed:false,blocked:true,cls:'D',reason:'temporarily_unsupported',message:D_CLASS_DESCRIPTION,override:false})
    }else{
        _nativeSafety=Object.assign({},base,{allowed:nativeClass(mode),blocked:false,cls:mode,reason:'user_override',message:'',override:true})
    }
    return nativeSafety()
}
function nativeFailureMessage(){return _nativeSafety.blocked?_nativeSafety.message:UNAVAILABLE}
// Read file identity only. Never dlopen/dlsym, invoke a singleton, send a render
// request or infer a layout from a successful unsafe probe. Require one desktop,
// a single mapped Falcon file and a matching on-disk inode (reject replaced libs).
const NATIVE_IDENTITY_CMD = `
p=$(pidof miniapp 2>/dev/null); case "$p" in ''|*[!0-9]*) exit 1;; esac
[ -r /proc/$p/maps ] || exit 1
awk '$6 ~ /\\/libfalcon.*\\.so/ && (NF!=6 || $6 !~ /^\\/(usr\\/)?lib\\/libfalcon\\.so$/) {bad=1} END{exit bad}' /proc/$p/maps || exit 1
lib=$(awk '$2 ~ /^r.x/ && $6 ~ /^\\/(usr\\/)?lib\\/libfalcon\\.so$/ && NF==6 {print $6}' /proc/$p/maps | sort -u)
case "$lib" in /lib/libfalcon.so|/usr/lib/libfalcon.so) ;; *) exit 1;; esac
inode=$(stat -Lc %i "$lib" 2>/dev/null) || exit 1
awk -v lib="$lib" -v inode="$inode" '$6==lib && $2 ~ /^r.x/ && $5==inode && NF==6 {ok=1} END{exit !ok}' /proc/$p/maps || exit 1
hash=$(md5sum "$lib" 2>/dev/null) || exit 1; hash=\${hash%% *}
# Old pages can leave a globally registered fpsctl behind. Accept only the
# shipped, unchanged module, and never touch an unknown stale implementation.
awk '$6 ~ /\\/libjsapi_fpsctl.*\\.so/ && !(NF==6 || (NF==7 && $7=="(deleted)")) {bad=1} END{exit bad}' /proc/$p/maps || { echo MODULE=unknown; exit 1; }
mods=$(awk '$6 ~ /\\/libjsapi_fpsctl.*\\.so/ {print $6}' /proc/$p/maps | sort -u)
for f in $mods; do
    case "$f" in /userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so|/userdisk/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so|/userdata/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so|/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so) ;; *) echo MODULE=unknown; exit 1;; esac
    records=$(awk -v lib="$f" '$6==lib && $3=="00000000" && (NF==6 || (NF==7 && $7=="(deleted)")) {print $1 ":" $5}' /proc/$p/maps)
    [ -n "$records" ] || exit 1
    for record in $records; do
        mapped=\${record%%:*}; expected_inode=\${record#*:}
        source=$f
        if [ -r /proc/$p/map_files/$mapped ]; then source=/proc/$p/map_files/$mapped; fi
        mi=$(stat -Lc %i "$source" 2>/dev/null) || exit 1
        [ "$mi" = "$expected_inode" ] || exit 1
        case "$f" in
            *libjsapi_fpsctl_rates117*) offset=1896; count=2808; expected=0b9ba84c3fe1ca953ad8ff0631a2d386;;
            *) offset=1824; count=2816; expected=58405d5e55a0c65bd5d59cbf36c58736;;
        esac
        mh=$(dd if="$source" bs=1 skip=$offset count=$count 2>/dev/null | md5sum) || exit 1; mh=\${mh%% *}
        [ "$mh" = "$expected" ] || { echo MODULE=unknown; exit 1; }
    done
done
printf 'FALCON=%s\\nMODULE=verified\\n' "$hash"`
async function initNativeSafety(board,dtModel=''){
    const epoch=++_nativeEpoch, cls=detectModel(board,dtModel)
    _fpsctl=undefined
    _automaticNativeSafety=null
    _nativeSafety={ready:false,allowed:false,blocked:true,cls,board:String(board||''),falconMd5:'',reason:'checking',message:'正在核实设备与引擎身份。'}
    const finish=(allowed,blocked,reason,hash='')=>{
        if(epoch!==_nativeEpoch)return nativeSafety()
        _nativeSafety={ready:true,allowed,blocked,cls,board:String(board||''),falconMd5:hash,reason,message:blocked?(cls==='D'?D_CLASS_DESCRIPTION:NATIVE_UNSUPPORTED):'',override:false}
        _automaticNativeSafety=Object.assign({},_nativeSafety)
        return nativeSafety()
    }
    if(cls==='D')return finish(false,true,'temporarily_unsupported')
    // No identity discovery or native loading is necessary for the existing A route.
    if(cls==='A')return finish(false,false,'dbg_route')
    const expected=NATIVE_FALCON_MD5[String(board||'')]
    if(!expected)return finish(false,true,'unsupported_board')
    const raw=await sh(NATIVE_IDENTITY_CMD)
    if(epoch!==_nativeEpoch)return nativeSafety()
    if(raw.includes('MODULE=unknown'))return finish(false,true,'unsupported_module')
    const match=/^FALCON=([a-f0-9]{32})\nMODULE=verified$/.exec(raw)
    if(!match)return finish(false,true,'identity_unavailable')
    if(match[1]===expected)return finish(true,false,'validated',match[1])
    // Same-board firmware variants can expose a different Falcon build while
    // retaining a compatible Choreographer layout. Let the shipped native
    // module perform its read-only structural probe before rejecting it.
    _nativeSafety={ready:true,allowed:true,blocked:false,cls,board:String(board||''),falconMd5:match[1],reason:'runtime_checking',message:'正在核实原生调帧布局。',override:false}
    const runtime=probeNativeFps()
    if(runtime && runtime.ok===true)return finish(true,false,'validated_runtime',match[1])
    return finish(false,true,'unverified_engine',match[1])
}
function fpsctl() {
    if (!_nativeSafety.ready || !_nativeSafety.allowed) return null
    if (_fpsctl !== undefined) return _fpsctl
    try {
        const m = require('fpsctl_rates117')
        _fpsctl = m && typeof m.setFps === 'function' && typeof m.probe === 'function' ? m : null
    } catch (_) { _fpsctl = null }
    return _fpsctl
}
function probeNativeFps() {
    const m = fpsctl()
    if (!m) return null
    try {
        const r = JSON.parse(m.probe())
        return r && r.ok===true && Number.isInteger(r.fps) && r.fps>0 && r.fps<=240 ? r : null
    } catch (_) { return null }
}
function setNativeFps(f) {
    if(!SUPPORTED_LEVELS.includes(f))return false
    const m = fpsctl()
    if (!m) return false
    try {
        const r = JSON.parse(m.setFps(f))
        return !!(r && r.ok===true && r.fps===f)
    } catch (_) { return false }
}
async function setLevel(f,cls='A') {
    if (!SUPPORTED_LEVELS.includes(f) || cls==='D' || !_nativeSafety.ready || _nativeSafety.blocked) return false
    if (nativeClass(cls)) {
        if(cls!==_nativeSafety.cls || !probeNativeFps() || !setNativeFps(f)) return false
        const actual=probeNativeFps()
        return !!actual && actual.fps===f
    }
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
    return {w:valid(s.width)? +s.width :936, h:valid(s.height)? +s.height :280, direction:Number(s.direction)||0, fps:SUPPORTED_LEVELS.includes(+s.fps_max)? +s.fps_max :30}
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

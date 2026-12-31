// Resolve only data-partition links. Never replace the symlink or edit an arbitrary target.
const HOOKS = ['/userdisk/skip_re/skip_login.sh','/userdata/skip_re/skip_login.sh']
const TAG = '# [笔上调度]'
function launchLine(dir) { return '[ -x '+dir+'/boot.sh ] && '+dir+'/boot.sh &' }
const resolveHook=`
h=$(readlink -f "$p") || exit 1
case "$h" in /userdisk/*|/userdata/*) ;; *) exit 1;; esac
[ ! -L "$h" ] && { [ ! -e "$h" ] || { [ -f "$h" ] && [ -r "$h" ]; }; } || exit 1
`
async function startup(dir) {
    if(!dir)return null
    const result=await sh(`hook=
for p in ${HOOKS.join(' ')}; do if [ -f "$p" ] || [ -L "$p" ]; then hook=$p; break; fi; done
if [ -z "$hook" ]; then
    for p in /userdisk/ /userdata/; do if [ -d "$p" ] && [ -w "$p" ]; then hook="$p"skip_re/skip_login.sh; break; fi; done
fi
[ -n "$hook" ] || exit 1
printf '%s\\n' "$hook"
p=$hook; b=${quote(dir+'/boot.sh')}
if [ ! -e "$p" ] && [ ! -L "$p" ]; then echo absent
else
    ${resolveHook}
    n=0; managed=0; prev=; cr=$(printf '\\r')
    while IFS= read -r l || [ -n "$l" ]; do
        l=\${l%"$cr"}
        if [ "$l" = ${quote(launchLine(dir))} ]; then
            n=$((n+1))
            if [ "$prev" = ${quote(TAG)} ]; then managed=$((managed+1)); fi
        fi
        prev=$l
    done < "$h"
    if [ "$n" = 1 ] && [ ! -x "$h" ]; then echo permission; else echo "$n/$n"; fi
    if [ "$managed" = 0 ] && [ "$n" = 1 ]; then echo reuse; fi
fi
[ ! -L "$b" ] || exit 1
if [ -x "$b" ] && [ -f "$b" ]; then echo on; else echo off; fi`)
    const rows=result.split(/\r?\n/).map(row=>row.trim()), hook=rows.shift(), match=rows[0], flag=rows[rows.length-1]
    if(!HOOKS.includes(hook))return null
    if(!/^(absent|permission|\d+\/\d+)$/.test(match)||!['on','off'].includes(flag))return null
    const active=flag==='on' && (match==='1/1'||(await sh('head -n 2 '+dir+'/boot.sh 2>/dev/null')).includes('HOLD108'))
    return {hook,match,active,reuse:rows.includes('reuse')}
}
// Insert immediately after the shebang, before any early exit. Keep non-owned lines byte-for-byte.
async function editHook(hook,dir,on,removeExact=false,kind='boot'){
    if(!HOOKS.includes(hook)||!dir||!['boot','awake','penTip','touchGain'].includes(kind))return false
    const tag=kind==='touchGain'?'# [笔上调度 触控增强]':kind==='penTip'?'# [笔上调度 智能笔头]':kind==='awake'?'# [笔上调度 系统休眠]':TAG
    const line=kind==='touchGain'?'[ -x '+dir+'/touch-boot.sh ] && '+dir+'/touch-boot.sh &':kind==='penTip'?'[ -x '+dir+'/pen-tip-boot.sh ] && '+dir+'/pen-tip-boot.sh &':kind==='awake'?'[ -x '+dir+'/awake-boot.sh ] && '+dir+'/awake-boot.sh &':launchLine(dir)
    const cmd=`p=${quote(hook)}; tag=${quote(tag)}; line=${quote(line)}; on=${on?1:0}; remove_exact=${removeExact?1:0}
if [ "$on" = 1 ]; then mkdir -p "\${p%/*}" || exit 1
elif [ ! -e "$p" ] && [ ! -L "$p" ]; then echo OK; exit 0; fi
${resolveHook}
attrs=; restore_i=0; restore_a=0; committed=0
if [ -f "$h" ]; then
    attrs=$(lsattr -d "$h" 2>/dev/null || true)
    case "\${attrs%% *}" in *i*) restore_i=1;; esac
    case "\${attrs%% *}" in *a*) restore_a=1;; esac
fi
umask 077
exec 8<"\${h%/*}" && flock -n 8 || exit 1
t=$(mktemp "$h.ps.XXXXXX") || exit 1
cleanup(){
    rc=$?
    trap - EXIT HUP INT TERM
    if [ "$restore_a" = 1 ]; then chattr +a "$h" 2>/dev/null || rc=1; fi
    if [ "$restore_i" = 1 ]; then chattr +i "$h" 2>/dev/null || rc=1; fi
    rm -f "$t"
    if [ "$committed" = 1 ] && [ "$rc" = 0 ]; then echo OK; fi
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
insert(){ if [ "$on" = 1 ]; then printf '%s\\n%s\\n' "$tag" "$line"; fi; }
rewrite(){
    first=1; pending=; cr=$(printf '\\r')
    while :; do
        l=; nl=1; IFS= read -r l || nl=0
        [ "$nl" = 1 ] || [ -n "$l" ] || break
        if [ "$first" = 1 ]; then
            first=0
            case "$l" in '#!'*) printf '%s\\n' "$l" || return 1; insert || return 1; continue;; esac
            insert || return 1
        fi
        plain=\${l%"$cr"}
        if [ -n "$pending" ]; then
            if [ "$plain" = "$line" ]; then pending=; continue; fi
            printf '%s\\n' "$pending" || return 1; pending=
        fi
        if [ "$plain" = "$tag" ] && [ "$nl" = 1 ]; then pending=$l; continue; fi
        if [ "$remove_exact" = 1 ] && [ "$plain" = "$line" ]; then continue; fi
        printf '%s' "$l" || return 1
        if [ "$nl" = 1 ]; then printf '\\n' || return 1; fi
    done
    if [ -n "$pending" ]; then printf '%s\\n' "$pending" || return 1; fi
    if [ "$first" = 1 ] && [ "$on" = 1 ]; then printf '#!/bin/sh\\n' && insert || return 1; fi
}
if [ -f "$h" ]; then
    before=$(cksum < "$h") || exit 1
    [ ! -L "$h.ps-backup" ] && [ ! -d "$h.ps-backup" ] || exit 1
    if [ ! -e "$h.ps-backup" ]; then cp -p "$h" "$h.ps-backup" || exit 1; fi
    cp -p "$h" "$t" && rewrite < "$h" > "$t" || exit 1
    if cmp -s "$h" "$t" && { [ "$on" = 0 ] || [ -x "$h" ]; }; then committed=1; exit 0; fi
    if [ "$on" = 1 ]; then chmod u+x "$t" || exit 1; fi
else
    [ "$on" = 1 ] || { echo OK; exit 0; }
    rewrite </dev/null > "$t" && chmod 755 "$t" || exit 1
fi
if [ -n "$before" ]; then [ "$(cksum < "$h")" = "$before" ] || exit 1; else [ ! -e "$h" ] || exit 1; fi
[ "$(readlink -f "$p")" = "$h" ] && sh -n "$t" || exit 1
if [ "$restore_i" = 1 ]; then chattr -i "$h" || exit 1; fi
if [ "$restore_a" = 1 ]; then chattr -a "$h" || exit 1; fi
if [ -n "$before" ]; then [ "$(cksum < "$h")" = "$before" ] || exit 1; fi
mv -f "$t" "$h" || exit 1
committed=1`
    return await sh(cmd)==='OK'
}
// The lifecycle still calls this 1.0.8 hook. C is now gated by the native probe.
function retiredBoard(){return ''}
const SMOOTH_SOURCE=/*SMOOTH_SOURCE*/null
// On upgrade, wait for the old singleton to observe the missing launcher.
async function retireHelper(dir,name){
    if(!dir||!['smooth','boot'].includes(name))return false
    const lock=name==='boot'?'hold.lock':'smooth.lock'
    const prior=await load(dir,name+'.sh.disabled')
    if(prior){
        const owned=name==='boot'?(prior.includes('# HOLD108 PenScheduler ')&&prior.includes("D='"+dir+"'"))||prior.startsWith('#!/bin/sh\nF=$(cat '+dir+'/target_fps)'):(prior.includes('GPU policy v109.')||prior.includes('# P5 compositor floor, independent of render settings. Own only our change.'))&&prior.includes("D='"+dir+"'")
        if(!owned)return false
    }
    return await sh(`cd ${dir} || exit 1
[ ! -L ${name}.sh ] && [ ! -L ${name}.sh.disabled ] && [ ! -L ${lock} ] && [ ! -d ${name}.sh.disabled ] || exit 1
if [ -e ${name}.sh ]; then mv -f ${name}.sh ${name}.sh.disabled || exit 1; fi
if [ -f ${lock} ]; then
    exec 8<${lock} || exit 1
    i=0; while ! flock -n 8; do i=$((i+1)); [ $i -lt 62 ] || exit 1; usleep 100000 2>/dev/null || sleep 0.1; done
fi
    # Older finite helpers have no lock and can have cached the old target.
    # Refuse completion while an exact script argument remains alive; a later
    # retry succeeds after the bounded old helper exits. Never signal a shell by name.
    for proc in /proc/[0-9]*/cmdline; do
        [ -r "$proc" ] || continue
        args=$(tr '\\000' '\\n' < "$proc" 2>/dev/null) || { [ ! -e "$proc" ] && continue; exit 1; }
        if printf '%s\\n' "$args" | {
            IFS= read -r exe || exit 1
            IFS= read -r script || exit 1
            case "$exe" in sh|ash|bash|*/sh|*/ash|*/bash) ;; *) exit 1;; esac
            [ "$script" = "$PWD/${name}.sh" ] || [ "$script" = "$PWD/${name}.sh.disabled" ]
        }; then exit 1; fi
    done
echo OFF`)==='OFF'
}
async function gpuScript(dir){
    if(!dir||!SMOOTH_SOURCE)return false
    const script=SMOOTH_SOURCE.replace('__DIR__',dir)
    if((await load(dir,'smooth.sh'))===script.trim() && await sh('test -x '+dir+'/smooth.sh && test ! -L '+dir+'/smooth.sh && echo OK')==='OK')return true
    if(await sh('test -f '+dir+'/smooth.sh && echo OLD')==='OLD' && !await retireHelper(dir,'smooth'))return false
    return await sh(`cd ${dir} || exit 1
[ ! -L smooth.sh ] && [ ! -d smooth.sh ] || exit 1
umask 077; t=$(mktemp ./smooth.XXXXXX) || exit 1
trap 'rm -f "$t"' EXIT
printf %s ${quote(script)} > "$t" && sh -n "$t" && chmod 700 "$t" && mv -f "$t" smooth.sh && echo OK`)==='OK'
}
async function gpuCeiling(dir){
    if(nativeSafety().blocked)return 0
    if(!dir||!SMOOTH_SOURCE)return 0
    const result=await sh(`cd ${dir} || exit 1
/bin/sh -c ${quote(SMOOTH_SOURCE.replace('__DIR__',dir))} probe probe`)
    return /^\d{7,10}$/.test(result)?Math.round(Number(result)/1e6):0
}
async function smoothPolicy(dir,f,cls,extreme){
    if(nativeSafety().blocked)return false
    if(!dir||!SMOOTH_SOURCE)return false
    if(extreme===undefined)extreme=(await load(dir,'extreme_mode'))==='1'
    if(extreme && cls!=='C'){
        if(await sh('test -f '+dir+'/smooth.sh && echo OLD')==='OLD')return retireHelper(dir,'smooth')
        return false
    }
    if(!extreme && (cls!=='C'||f<=30)){
        if(await sh('test -f '+dir+'/smooth.sh && echo OLD')==='OLD')return retireHelper(dir,'smooth')
        return true
    }
    if(!extreme && (await sh('get_pcba_version 2>/dev/null | head -1'))!=='Almond_V0')return false
    if(!await gpuScript(dir))return false
    const result=await sh(`cd ${dir} || exit 1
p=$(pidof miniapp); case "$p" in ''|*[!0-9]*) exit 1;; esac
read -r line < /proc/$p/stat || exit 1; set -- $line
stamp="$p-\${22}"; umask 077; t=$(mktemp ./session.XXXXXX) || exit 1
printf '%s %s\n' "$stamp" ${cls==='C'?'C':cls==='B'?'B':'A'} > "$t" && mv -f "$t" gpu_session || exit 1
(setsid /bin/sh "$PWD/smooth.sh" "$p" </dev/null >/dev/null 2>&1 &)
for i in 1 2 3 4 5 6 7 8 9; do
    usleep 160000 || sleep 1
    if [ -f smooth.state ] && [ -f smooth.lock ]; then
        read -r seen pol level ext actual hot < smooth.state
        if [ "$seen" = "$stamp" ] && [ "$pol" = ${cls==='C'?'C':cls==='B'?'B':'A'} ] && [ "$ext" = ${extreme?1:0} ] && [ "$level" = "$(cat target_fps)" ]; then
            if (exec 8<smooth.lock && ! flock -n 8); then echo LIVE;exit 0;fi
        fi
    fi
done`)
    return result==='LIVE'
}
const HOLD_SOURCE=/*HOLD_SOURCE*/null
function startupText(dir,cls='A'){return HOLD_SOURCE.replace('__DIR__',dir).replace('__CLASS__',cls==='B'?'B':cls==='C'?'C':cls==='S'?'S':'A')}
async function installHold(dir,upgrade,cls='A'){
    const path=dir+'/boot.sh',tmp=path+'.new.'+Date.now()
    const script=startupText(dir,cls)
    const guard='[ ! -L '+path+' ] && [ ! -d '+path+' ] && '
    const keep=upgrade?'( [ -e '+path+'.pre108 ] || cp -p '+path+' '+path+'.pre108 ) && ':''
    const result=await sh(guard+keep+'(umask 077; set -C; printf %s '+quote(script)+' > '+tmp+') && sh -n '+tmp+' && chmod 700 '+tmp+' && mv -f '+tmp+' '+path+' && echo READY')
    return result==='READY'
}
async function startHold(dir,applied,cls){
    if(cls==='B' && await sh('cd '+dir+' && [ cfg.json -ef /etc/miniapp/resources/cfg.json ] && echo MOUNTED')!=='MOUNTED')return false
    const script=dir+'/boot.sh'
    const flag=applied?' applied':''
    // Keep the launching shell alive until the worker detaches and confirms this desktop.
    return await sh(`cd ${dir} || exit 1
[ -x boot.sh ] && [ ! -L hold.lock ] || exit 1
confirmed(){
    [ -f hold.status ] && [ -f hold.lock ] || return 1
    (exec 8<hold.lock || exit 1; flock -n 8 && exit 1
     p=$(pidof miniapp); case "$p" in ''|*[!0-9]*) exit 1;; esac
     read -r line < /proc/$p/stat || exit 1
     set -- $line
     read -r stamp ok < hold.status || exit 1
     [ "$stamp" = "$p-\${22}" ] && [ "$ok" = 1 ])
}
for attempt in 1 2; do
    (setsid /bin/sh ${script}${flag} </dev/null >/dev/null 2>&1 &)
    for pause in 1 2 3 4; do
        sleep 0.15
        if confirmed; then sleep 0.15; if confirmed; then echo STARTED; exit 0; fi; fi
    done
done`)==='STARTED'
}
async function inspectHold(dir,cls='A'){
    const script=await load(dir,'boot.sh')
    if(script===startupText(dir,cls).trim()){
        const r=await sh('cd '+dir+' || exit 1; if [ -f hold.lock ] && command -v flock >/dev/null; then (exec 8<hold.lock; if ! flock -n 8; then p=$(pidof miniapp); case "$p" in ""|*[!0-9]*) echo WAIT;; *) if [ -r /proc/$p/stat ]; then read -r line < /proc/$p/stat; set -- $line; read -r stamp ok < hold.status; if [ "$stamp" = "$p-${22}" ] && [ "$ok" = 1 ]; then echo LIVE; else echo WAIT; fi; fi;; esac; fi); fi')
        return r==='LIVE'||r==='WAIT'?r:'RESTART'
    }
    if(script.startsWith('#!/bin/sh\n# HOLD108 PenScheduler ') && script.includes("D='"+dir+"'"))return 'LEGACY'
    if(script.startsWith('#!/bin/sh\nF=$(cat '+dir+'/target_fps) || exit 1') && script.includes('http://localhost/setRenderConfig') && script.endsWith('exit 1'))return 'LEGACY'
    return 'UNKNOWN'
}
const CFG_PATH='/etc/miniapp/resources/cfg.json'
// Only mount the private copy. A foreign bind mount must survive both apply and reset.
async function syncCfgMount(dir,fps){
    if(!dir||!SUPPORTED_LEVELS.includes(fps))return false
    const cfg=dir+'/cfg.json'
    const raw=await sh('cat '+CFG_PATH+' 2>/dev/null')
    let json
    try{
        json=JSON.parse(raw)
        if(!json.screen||typeof json.screen!=='object'||Array.isArray(json.screen))return false
        json.screen.fps_max=fps
    }catch(_){return false}
    const result=await sh(`umask 077; src=${CFG_PATH}; cfg=${quote(cfg)}
[ ! -L "$cfg" ] && [ ! -d "$cfg" ] || exit 1
mount_state(){
    table=$(cat /proc/self/mountinfo) || return 1
    [ -n "$table" ] || return 1
    count=0; best=-1; backing=; expected=; mounted_dev=; mounted_root=
    while IFS=' ' read -r id parent dev root point flags rest; do
        case "$id:$parent:$dev" in *[!0-9:]*|'') return 1;; esac
        [ -n "$rest" ] && [ -n "$root" ] && [ -n "$point" ] || return 1
        case "$root$point" in *\\\\*) return 1;; esac
        if [ "$point" = "$src" ]; then
            count=$((count+1)); mounted_dev=$dev; mounted_root=$root
        fi
        case "$cfg" in
            "$point"/*|/*)
                if [ "$point" = / ]; then suffix=\${cfg#/}
                else case "$cfg" in "$point"/*) suffix=\${cfg#"$point"/};; *) continue;; esac; fi
                length=\${#point}
                if [ "$length" -gt "$best" ]; then
                    best=$length; backing=$dev; expected=\${root%/}/$suffix
                fi;;
        esac
    done <<MOUNT_TABLE
$table
MOUNT_TABLE
    [ "$count" -le 1 ] || return 1
    if [ "$count" = 0 ]; then echo NONE; return 0; fi
    [ ! -L "$cfg" ] && [ -f "$cfg" ] || return 1
    if [ "$cfg" -ef "$src" ]; then echo OWN; return 0; fi
    [ "$best" -ge 0 ] && [ -n "$backing" ] && [ -n "$expected" ] || return 1
    # Same backing root with a different inode may be an orphaned private bind.
    # Only a different identified backing object can be reported as foreign.
    if [ "$mounted_dev" != "$backing" ] || [ "$mounted_root" != "$expected" ]; then
        echo FOREIGN; return 0
    fi
    return 1
}
state=$(mount_state) || exit 1
case "$state" in
    OWN) umount "$src" || exit 1
         [ "$(mount_state)" = NONE ] || exit 1;;
    NONE) :;;
    FOREIGN) echo FOREIGN; exit 1;;
    *) exit 1;;
esac
t=$(mktemp "$cfg.XXXXXX") || exit 1
trap 'rm -f "$t"' EXIT
printf %s ${quote(JSON.stringify(json))} > "$t" && chmod 644 "$t" && mv -f "$t" "$cfg" && mount --bind "$cfg" "$src" || exit 1
[ "$(mount_state)" = OWN ] && [ "$cfg" -ef "$src" ] && echo OK`)
    syncCfgMount.lastResult=result==='OK'?'own':result==='FOREIGN'?'foreign':'failed'
    return result==='OK'
}
async function clearCfgMount(dir){
    if(!dir){clearCfgMount.lastResult='failed';return false}
    const result=await sh(`src=${CFG_PATH}; cfg=${quote(dir+'/cfg.json')}
mount_state(){
    table=$(cat /proc/self/mountinfo) || return 1
    [ -n "$table" ] || return 1
    count=0; best=-1; backing=; expected=; mounted_dev=; mounted_root=
    while IFS=' ' read -r id parent dev root point flags rest; do
        case "$id:$parent:$dev" in *[!0-9:]*|'') return 1;; esac
        [ -n "$rest" ] && [ -n "$root" ] && [ -n "$point" ] || return 1
        case "$root$point" in *\\\\*) return 1;; esac
        if [ "$point" = "$src" ]; then
            count=$((count+1)); mounted_dev=$dev; mounted_root=$root
        fi
        case "$cfg" in
            "$point"/*|/*)
                if [ "$point" = / ]; then suffix=\${cfg#/}
                else case "$cfg" in "$point"/*) suffix=\${cfg#"$point"/};; *) continue;; esac; fi
                length=\${#point}
                if [ "$length" -gt "$best" ]; then
                    best=$length; backing=$dev; expected=\${root%/}/$suffix
                fi;;
        esac
    done <<MOUNT_TABLE
$table
MOUNT_TABLE
    [ "$count" -le 1 ] || return 1
    if [ "$count" = 0 ]; then echo NONE; return 0; fi
    [ ! -L "$cfg" ] && [ -f "$cfg" ] || return 1
    if [ "$cfg" -ef "$src" ]; then echo OWN; return 0; fi
    [ "$best" -ge 0 ] && [ -n "$backing" ] && [ -n "$expected" ] || return 1
    # Same backing root with a different inode may be an orphaned private bind.
    # Only a different identified backing object can be reported as foreign.
    if [ "$mounted_dev" != "$backing" ] || [ "$mounted_root" != "$expected" ]; then
        echo FOREIGN; return 0
    fi
    return 1
}
state=$(mount_state) || exit 1
case "$state" in
    OWN) umount "$src" || exit 1
         [ "$(mount_state)" = NONE ] || exit 1;;
    NONE) :;;
    FOREIGN) echo FOREIGN; exit 0;;
    *) exit 1;;
esac
echo DONE`)
    clearCfgMount.lastResult=result==='DONE'?'clear':result==='FOREIGN'?'foreign':'failed'
    return result==='DONE'||result==='FOREIGN'
}
async function disableHold(dir){return retireHelper(dir,'boot')}
async function migrateHold(dir,cls){
    const status=await inspectHold(dir,cls)
    if(status==='UNKNOWN')return false
    if(status!=='LEGACY')return true
    const backup=await sh(`cd ${dir} && [ ! -L boot.sh ] && [ -f boot.sh ] && ( [ -f boot.sh.pre109 ] || cp -p boot.sh boot.sh.pre109 ) && echo OK`)
    if(backup!=='OK')return false
    if(await retireHelper(dir,'boot') && await installHold(dir,false,cls) && await startHold(dir,true,cls))return true
    await sh(`cd ${dir} && [ -f boot.sh.disabled ] && [ ! -L boot.sh.disabled ] && mv -f boot.sh.disabled boot.sh && (setsid /bin/sh "$PWD/boot.sh" applied </dev/null >/dev/null 2>&1 &)`)
    return false
}
async function setStartup(dir,on,fps,cls='A'){
    const state=await startup(dir)
    if(!state)return false
    if(!on){
        const stopped=!state.active || await disableHold(dir)
        // The switch controls boot replay only. The active session keeps its settings.
        const removed=state.reuse||state.match==='absent'||state.match==='0/0'||await editHook(state.hook,dir,false)
        const cleared=cls!=='B'|| await clearCfgMount(dir)
        const tipCleared=typeof syncPenTipBoot!=='function'||await syncPenTipBoot(dir,false)
        return stopped && removed && cleared && tipCleared
    }
    if(nativeSafety().blocked && await load(dir,'silent_mode')==='1')cls='S'
    if(await load(dir,'reset.pending'))return false
    if(!SUPPORTED_LEVELS.includes(fps))return false
    if(cls!=='S' && (nativeSafety().blocked || (nativeClass(cls) && (!nativeSafety().allowed || nativeSafety().cls!==cls))))return false
    if(cls==='C' && !nativeSafety().override && !/^(Almond_V0|Cherry-3566_V0|RK3566_Cherry_V0)$/.test(await sh('get_pcba_version 2>/dev/null | head -1')))return false
    if(await sh('command -v flock >/dev/null && command -v setsid >/dev/null && echo TOOLS')!=='TOOLS')return false
    if(cls!=='S' && (!await setLevel(fps,cls)||!await save(dir,'target_fps',String(fps))))return false
    if(cls==='B' && !await syncCfgMount(dir,fps))return false
    const installed=state.active ? await migrateHold(dir,cls) : await installHold(dir,false,cls)
    if(installed && await startHold(dir,true,cls) && (state.match==='1/1'||await editHook(state.hook,dir,true))){
        const confirmed=await startup(dir)
        if(confirmed && confirmed.match==='1/1' && confirmed.active){
            if(typeof syncPenTipBoot==='function'&&!await syncPenTipBoot(dir,await load(dir,'pen_tip_mode')==='1'))return false
            if(cls!=='S')await smoothPolicy(dir,fps,cls);return true
        }
    }
    if(!state.active){
        if(installed)await disableHold(dir)
        if(cls==='B')await clearCfgMount(dir)
    }
    return false
}

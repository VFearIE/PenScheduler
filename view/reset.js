const RESET_OWNED_FILES=['pen_tip_mode','pen-tip-boot.sh','target_fps','extreme_mode','silent_mode','sleep_mode','sleep_key_verified','awake-boot.sh','gpu_session','hold.status','smooth.state','resume.pending','resume.ok','cfg.json','gpu.baseline','boot.sh','boot.sh.disabled','boot.sh.pre108','boot.sh.pre109','smooth.sh','smooth.sh.disabled','smooth.disabled']
async function resetStopHelpers(dir){
    for(const name of ['boot','smooth']){
        const text=await load(dir,name+'.sh')
        if(text){
            const known=name==='boot'?(text.includes('# HOLD108 PenScheduler ')&&text.includes("D='"+dir+"'"))||text.startsWith('#!/bin/sh\nF=$(cat '+dir+'/target_fps)'):text.includes('# GPU policy v109.')&&text.includes("D='"+dir+"'")
            if(!known)return {ok:false,reason:'存在未识别的'+name+'脚本，已保留，请上传诊断'}
        }
        if(!await retireHelper(dir,name))return {ok:false,reason:name==='boot'?'保持助手未退出':'GPU 助手未退出'}
    }
    return {ok:true}
}
async function resetGpuReceipt(dir){
    // New helpers record the boot and write ownership before touching min_freq.
    const receipt=await load(dir,'gpu.baseline')
    if(!receipt){
        // Old helpers lack a persisted original value. Verify their last owned
        // floor is no longer present; never guess and overwrite a foreign floor.
        const state=await load(dir,'smooth.state')
        if(!state)return true
        const match=/^\d+-\d+ [ABC] (?:10|20|30|45|48|60) [01] (\d+) [01]$/.exec(state)
        if(!match)return false
        const owned=Number(match[1])
        return await sh(`n=0; node=
for g in /sys/class/devfreq/*gpu*; do
    [ -r "$g/min_freq" ] && [ -r "$g/available_frequencies" ] || continue
    n=$((n+1)); node=$g
done
[ "$n" = 1 ] || exit 1
read -r current < "$node/min_freq" || exit 1
case "$current" in ''|*[!0-9]*) exit 1;; esac
lowest=0
for f in $(cat "$node/available_frequencies"); do
    case "$f" in ''|*[!0-9]*) exit 1;; esac
    if [ "$lowest" = 0 ] || [ "$f" -lt "$lowest" ]; then lowest=$f; fi
done
[ "$lowest" -gt 0 ] || exit 1
if [ "$current" != ${owned} ] || [ "$current" = "$lowest" ]; then echo RELEASED; fi`).then(v=>v==='RELEASED')
    }
    return await sh(`cd ${dir} || exit 1
[ ! -L gpu.baseline ] && [ -f gpu.baseline ] || exit 1
exec 8<gpu.baseline || exit 1
read -r boot node original owned extra <&8 || exit 1
[ -z "$extra" ] || exit 1
if read -r second <&8 || [ -n "$second" ]; then exit 1; fi
case "$boot" in ????????-????-????-????-????????????) ;; *) exit 1;; esac
case "$node" in /sys/class/devfreq/*gpu*) ;; *) exit 1;; esac
case "$original:$owned" in *[!0-9:]*|:*|*:) exit 1;; esac
[ "$original" -ge 1000000 ] && [ "$original" -le 5000000000 ] || exit 1
if [ "$owned" != 0 ]; then [ "$owned" -gt "$original" ] && [ "$owned" -le 5000000000 ] || exit 1; fi
[ "$boot" = "$(cat /proc/sys/kernel/random/boot_id)" ] || { echo OLD_BOOT; exit 0; }
if [ "$owned" != 0 ]; then
    read -r actual < "$node/min_freq" || exit 1
    if [ "$actual" = "$owned" ]; then
        printf '%s\n' "$original" > "$node/min_freq" || exit 1
        read -r actual < "$node/min_freq" || exit 1
        [ "$actual" = "$original" ] || exit 1
    fi
fi
echo RELEASED`).then(v=>v==='RELEASED'||v==='OLD_BOOT')
}
async function resetAwake(dir){
    const selected=(await load(dir,'sleep_mode'))==='1'
    const present=await sh('if [ -f '+dir+'/assets/awake-helper ]; then echo PRESENT; else echo ABSENT; fi')
    if(present==='ABSENT'){
        const residue=await sh('if [ -e '+dir+'/power/user.intent ] || [ -e '+dir+'/power/assist.lease ] || [ -e '+dir+'/power/service.status ]; then echo RESIDUE; else echo EMPTY; fi')
        return !selected&&residue==='EMPTY'
    }
    if(present!=='PRESENT')return false
    const result=await awakeRun(dir,'reset')
    if(!result.ok||result.user||result.assist||result.protected)return false
    const state=await awakeRun(dir,'status')
    return state.ok&&!state.protected&&!state.user&&!state.assist&&state.reason!=='cleanup-pending'
}
async function resetHooks(dir){
    const awakeScript=await load(dir,'awake-boot.sh')
    if(awakeScript&&(!awakeScript.includes('# AWAKE113 PenScheduler persistent user selection;')||!awakeScript.includes(quote(dir))))return false
    for(const hook of HOOKS){
        const present=await sh('if [ -e '+quote(hook)+' ] || [ -L '+quote(hook)+' ]; then echo YES; else echo NO; fi')
        if(present==='NO')continue
        if(present!=='YES'||!await editHook(hook,dir,false,true)||!await editHook(hook,dir,false,true,'awake')||!await editHook(hook,dir,false,true,'penTip'))return false
    }
    return true
}
async function resetAssistResidue(dir){
    return await sh(`d=${quote(dir+'/assist')}
[ ! -L "$d" ] || exit 1
if [ ! -d "$d" ]; then echo CLEAN; exit 0; fi
[ ! -L "$d/lock" ] || exit 1
if [ -f "$d/lock" ]; then (exec 8<"$d/lock"; flock -n 8) || exit 1; fi
if [ -e "$d/power-wrapper.sh" ]; then
    [ ! -L "$d/power-wrapper.sh" ] && [ -f "$d/power-wrapper.sh" ] || exit 1
    [ ! "$d/power-wrapper.sh" -ef /usr/bin/system_sleep_wakeup ] || exit 1
fi
if [ -e "$d/power.mount" ]; then
    [ ! -L "$d/power.mount" ] || exit 1
    read -r signature owner born mountid dev inode extra < "$d/power.mount" || exit 1
    [ "$signature" = PAP1 ] && [ -z "$extra" ] || exit 1
    current=$(stat -Lc '%d %i' /usr/bin/system_sleep_wakeup) || exit 1
    [ "$current" != "$dev $inode" ] || exit 1
fi
# A stale unvalidated lease is not enough evidence for deletion.
if [ -s "$d/power.lease" ]; then exit 1; fi
echo CLEAN`)==='CLEAN'
}
async function resetAssist(dir){
    const exists=await sh('if [ -e '+dir+'/assist/psassist ]; then echo YES; else echo NO; fi')
    if(exists==='NO')return await resetAssistResidue(dir)
    if(exists!=='YES')return false
    const result=await sh(`cd ${dir}/assist || exit 1
[ ! -L psassist ] && [ -f psassist ] && [ -x psassist ] && [ ! -L lock ] || exit 1
./psassist cancel "$PWD" >/dev/null 2>&1 || exit 1
for i in 1 2 3 4 5 6 7 8 9 10; do
    state=$(./psassist status "$PWD" 2>/dev/null | head -1)
    if [ "$state" = ENDED ]; then
        (exec 8>lock; flock -n 8) && { echo ENDED; exit 0; }
    fi
    sleep 0.2
done`)
    return result==='ENDED'&&await resetAssistResidue(dir)
}
async function resetAudio(dir){
    const pending=(await load(dir,'silent_mode'))==='1'
    const exists=await sh('if [ -f '+dir+'/assets/speaker-control.sh ]; then echo YES; else echo NO; fi')
    if(exists==='NO')return !pending&&await sh('for f in /run/pen-speaker-control/previous /run/pen-speaker-control/route.sock /run/pen-speaker-control/enabled /run/pen-speaker-control/holder.pid /run/pen-speaker-control/watcher.pid; do [ ! -e "$f" ] && [ ! -L "$f" ] || exit 1; done; echo CLEAR').then(v=>v==='CLEAR')
    if(exists!=='YES')return false
    const status=await speakerRun(dir,'status')
    if(!status.ok&&status.error!=='unsupported')return false
    // Restore also cancels opt-in repair intent; status alone is not a cleanup receipt.
    const restored=await speakerRun(dir,'restore')
    if(!restored.ok||restored.route!=='ready')return false
    return true
}
async function resetCleanup(dir){
    if(!await resetPowerKey(dir))return false
    if(!await resetPenTip(dir))return false
    for(const file of ['boot.sh.disabled','boot.sh.pre108','boot.sh.pre109','smooth.sh.disabled','smooth.disabled']){
        const text=await load(dir,file)
        if(!text)continue
        const known=file.startsWith('boot.')?(text.includes('# HOLD108 PenScheduler ')&&text.includes("D='"+dir+"'"))||text.startsWith('#!/bin/sh\nF=$(cat '+dir+'/target_fps)'):(text.includes('GPU policy v109.')||text.includes('# P5 compositor floor, independent of render settings. Own only our change.'))&&text.includes("D='"+dir+"'")
        if(!known)return false
    }
    const files=RESET_OWNED_FILES.map(quote).join(' ')
    return await sh(`cd ${dir} || exit 1
for f in ${files}; do [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1; done
for lock in hold.lock smooth.lock; do
    [ ! -L "$lock" ] || exit 1
    if [ -f "$lock" ]; then (exec 8<"$lock"; flock -n 8) || exit 1; fi
done
rm -f ${files} || exit 1
[ ! -L assets ] || exit 1
for f in assets/speaker-control.sh assets/speaker-route assets/awake-helper assets/power-key-check assets/pen-tip-guard; do
    [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1
    rm -f "$f" || exit 1
done
# Keep session history/diagnostics; remove the executable only after verified termination.
if [ -d assist ]; then
    [ ! -L assist ] || exit 1
    for f in assist/psassist assist/ca.pem assist/pid assist/control assist/renew.ack assist/transport.new assist/transport.status assist/awake-helper; do
        [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1
        rm -f "$f" || exit 1
    done
fi
echo CLEAN`)==='CLEAN'
}
async function completeReset(page){
    const dir=page.dir,done=[]
    if(!dir)return {ok:false,step:'存储目录不可用',done}
    page.resetBlocked=true
    if(!await save(dir,'reset.pending','1'))return {ok:false,step:'无法写入停用标记',done}
    const step=async(name,fn)=>{page.resetStep=name;page.message='正在'+name+'…';page.stage=Math.min(92,8+done.length*11)+'%';let ok=false;try{ok=await fn()}catch(_){ok=false}if(ok)done.push(name);return ok}
    if(!await step('停止后台保持',async()=>{const r=await resetStopHelpers(dir);page._resetReason=r.reason;return r.ok}))return {ok:false,step:page._resetReason||page.resetStep,done}
    if(!await step('核实 GPU 恢复',()=>resetGpuReceipt(dir)))return {ok:false,step:page.resetStep,done}
    if(!await step('移除开机入口',()=>resetHooks(dir)))return {ok:false,step:page.resetStep,done}
    if(!await step('解除配置挂载',()=>clearCfgMount(dir)))return {ok:false,step:page.resetStep,done}
    if(!await step('结束开发者协助',()=>resetAssist(dir)))return {ok:false,step:page.resetStep,done}
    if(!await step('解除系统保活',()=>resetAwake(dir)))return {ok:false,step:page.resetStep,done}
    if(!await step('恢复扬声器状态',()=>resetAudio(dir)))return {ok:false,step:page.resetStep,done}
    if(!await step('恢复系统帧率',async()=>{
        const cls=modelClass(page),hasTarget=await load(dir,'target_fps')
        if(!hasTarget&&nativeSafety().blocked)return true
        // Old releases used the stock 30 FPS baseline; unknown native layouts are never probed.
        if(nativeSafety().blocked)return !hasTarget
        return setLevel(30,cls)
    }))return {ok:false,step:page.resetStep,done}
    if(!await step('清理本应用辅助资源',()=>resetCleanup(dir)))return {ok:false,step:page.resetStep,done}
    if(!await sh('cd '+dir+' && [ ! -L reset.pending ] && rm -f reset.pending && echo DONE').then(x=>x==='DONE'))return {ok:false,step:'移除停用标记',done}
    page.resetBlocked=false;page.persistent=false;page.hasHook=false;page.extreme=false;page.sleepEnabled=false;page.sleepState='已关闭';page.silent=false;page.silentState='已关闭';page.fps=30;page.savedFps=0;page.appliedFps=30
    page.persistState='已关闭';page.persistNote='系统调整已解除，可安全停用或卸载APP'
    return {ok:true,done}
}

async function resetPenTip(dir){
    if(!dir)return false
    const exists=await sh('if [ -f '+quote(dir+'/assets/pen-tip-guard')+' ]; then echo PRESENT; else echo ABSENT; fi')
    if(exists==='ABSENT')return true
    if(exists!=='PRESENT')return false
    const r=await penTipRun(dir,'disable')
    return r.ok&&!r.enabled&&!r.protected
}

async function resetPowerKey(dir){
    if(!dir)return false
    return await sh(`cd ${quote(dir)} || exit 1
[ ! -L power-key-check ] || exit 1
if [ ! -d power-key-check ]; then echo CLEAN; exit 0; fi
if [ -f power-key-check/state ]; then
    [ ! -L power-key-check/state ] && [ ! -L assets/power-key-check ] && [ -x assets/power-key-check ] || exit 1
    read -r sig token rest < power-key-check/state || exit 1
    [ "$sig" = PK1 ] || exit 1
    ./assets/power-key-check cancel "$PWD/power-key-check" "$token" >/dev/null || exit 1
fi
echo CLEAN`)==='CLEAN'
}

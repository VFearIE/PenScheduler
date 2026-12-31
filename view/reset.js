const RESET_OWNED_FILES=['touch_gain_mode','touch_gain_factor','touch.resume','touch-boot.sh','touch.pending','touch-boot.lock','pen_tip_mode','pen-tip-boot.sh','target_fps','extreme_mode','silent_mode','sleep_mode','sleep_key_verified','awake-boot.sh','gpu_session','hold.status','smooth.state','resume.pending','resume.ok','cfg.json','gpu.baseline','boot.sh','boot.sh.disabled','boot.sh.pre108','boot.sh.pre109','smooth.sh','smooth.sh.disabled','smooth.disabled']
async function resetStopHelpers(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    const failed=[]
    for(const name of ['boot','smooth']){
        try{
            const text=await load(dir,name+'.sh')
            if(text){
                const known=name==='boot'?(text.includes('# HOLD108 PenScheduler ')&&text.includes("D='"+dir+"'"))||text.startsWith('#!/bin/sh\nF=$(cat '+dir+'/target_fps)'):text.includes('# GPU policy v109.')&&text.includes("D='"+dir+"'")
                if(!known){failed.push('存在未识别的'+name+'脚本，已保留，请上传诊断');continue}
            }
            if(!await resetRetireHelper(dir,name,scope))failed.push(name==='boot'?'保持助手未退出':'GPU 助手未退出')
        }catch(_){failed.push(name+'助手停止未确认')}
    }
    return {ok:!failed.length,reason:failed.join('；')}
}
async function resetGpuReceipt(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    // New helpers record the boot and write ownership before touching min_freq.
    const receipt=await load(dir,'gpu.baseline')
    if(!receipt){
        // Old helpers lack a persisted original value. Verify their last owned
        // floor is no longer present; never guess and overwrite a foreign floor.
        const state=await load(dir,'smooth.state')
        if(!state)return true
        const match=/^\d+-\d+ [ABC] (?:10|20|30|40|45|48|50|60) [01] (\d+) [01]$/.exec(state)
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
async function resetAwake(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    const selected=(await load(dir,'sleep_mode'))==='1'
    const present=await sh('if [ -f '+dir+'/assets/awake-helper ]; then echo PRESENT; else echo ABSENT; fi')
    if(present==='ABSENT'){
        const residue=await sh('if [ -e '+dir+'/power/user.intent ] || [ -L '+dir+'/power/user.intent ] || [ -e '+dir+'/power/assist.lease ] || [ -L '+dir+'/power/assist.lease ] || [ -e '+dir+'/power/service.status ] || [ -L '+dir+'/power/service.status ] || [ -e '+dir+'/power/cleanup.receipt ] || [ -L '+dir+'/power/cleanup.receipt ]; then echo RESIDUE; else [ ! -L '+dir+'/power ] && [ ! -L '+dir+'/power/service.lock ] || exit 1; if [ -e '+dir+'/power/service.lock ]; then (exec 9<'+dir+'/power/service.lock; flock -n 9) || exit 1; fi; echo EMPTY; fi')
        if(!selected&&residue==='EMPTY')return true
        if(!selected&&await sh(`cd ${quote(dir+'/power')} || exit 1
[ ! -L ${quote(dir+'/power')} ] || exit 1
for f in user.intent assist.lease service.status service.lock cleanup.receipt; do [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1; done
[ ! -e assist.lease ] && [ ! -e cleanup.receipt ] || exit 1
if [ -e user.intent ]; then [ "$(cat user.intent)" = 0 ] || exit 1; fi
[ -f service.status ] || exit 1
exec 8<service.status || exit 1
read -r signature boot pid start dev ino protected profile reason extra <&8 || exit 1
[ "$signature" = PSAW113 ] && [ -z "$extra" ] || exit 1
if read -r second <&8 || [ -n "$second" ]; then exit 1; fi
case "$boot" in ????????-????-????-????-????????????) ;; *) exit 1;; esac
case "$pid:$start:$dev:$ino:$protected:$profile" in *[!0-9:]*|:*|*:) exit 1;; esac
[ -n "$reason" ] && [ "$boot" != "$(cat /proc/sys/kernel/random/boot_id)" ] || exit 1
if [ -e service.lock ]; then (exec 9<service.lock; flock -n 9) || exit 1; fi
echo OLD_BOOT`)==='OLD_BOOT')return true
        // A prior cleanup may have removed the executable before finalizing the marker.
        // Restore it from our installed slot and verify native reset; never delete residue blindly.
        if(typeof prepareAwake!=='function'||!await scope.call(prepareAwake,dir,true))return false
    }else if(present!=='PRESENT')return false
    const result=await scope.call(awakeRun,dir,'reset')
    if(!result.ok||result.user||result.assist||result.protected)return false
    const state=await scope.call(awakeRun,dir,'status')
    return state.ok&&!state.protected&&!state.user&&!state.assist&&state.reason!=='cleanup-pending'
}
async function resetHooks(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    const awakeScript=await load(dir,'awake-boot.sh')
    let ok=!awakeScript||(awakeScript.includes('# AWAKE113 PenScheduler persistent user selection;')&&awakeScript.includes(quote(dir)))
    for(const hook of HOOKS){
        const present=await sh('if [ -e '+quote(hook)+' ] || [ -L '+quote(hook)+' ]; then echo YES; else echo NO; fi')
        if(present==='NO')continue
        if(present!=='YES'){ok=false;continue}
        for(const kind of ['boot','awake','penTip','touchGain']){
            try{if(!await scope.call(editHook,hook,dir,false,true,kind))ok=false}catch(_){ok=false}
        }
    }
    return ok
}
async function resetAssistResidue(dir,scope=resetOperationScope()){
    const {sh,load}=scope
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
async function resetInternalDebug(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    const d=dir+'/internal-debug'
    const raw=await sh('D='+quote(d)+'; [ ! -L "$D" ] || exit 1; if [ ! -d "$D" ]; then echo ABSENT; exit;fi; [ ! -L "$D/internal-debug-device" ] || exit 1; if [ -x "$D/internal-debug-device" ]; then "$D/internal-debug-device" cancel "$D";elif [ ! -e "$D/controller.state" ];then echo ABSENT;fi')
    if(raw==='ABSENT')return true
    try{return JSON.parse(raw).state==='stopped'}catch(_){return false}
}
async function resetAssist(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    let internal=false
    try{internal=await resetInternalDebug(dir,scope)}catch(_){}
    const exists=await sh('if [ -e '+dir+'/assist/psassist ]; then echo YES; else echo NO; fi')
    if(exists==='NO'){const clean=await resetAssistResidue(dir,scope);return internal&&clean}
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
    const clean=result==='ENDED'&&await resetAssistResidue(dir,scope)
    return internal&&clean
}
async function resetAudioResidueClear(scope=resetOperationScope()){
    const {sh}=scope
    return await sh('for f in /run/pen-speaker-control/previous /run/pen-speaker-control/route.sock /run/pen-speaker-control/enabled /run/pen-speaker-control/holder.pid /run/pen-speaker-control/watcher.pid; do [ ! -e "$f" ] && [ ! -L "$f" ] || exit 1; done; echo CLEAR')==='CLEAR'
}
async function resetAudio(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    const pending=(await load(dir,'silent_mode'))==='1'
    const exists=await sh('if [ -f '+dir+'/assets/speaker-control.sh ]; then echo YES; else echo NO; fi')
    if(exists==='NO'){
        if(!pending&&await resetAudioResidueClear(scope))return true
        // Normal speakerPrepare is intentionally blocked by the reset mutex.
        // Only this serialized reset owner may reconstruct its missing helper.
        if(typeof prepareSpeakerFiles!=='function'||!await scope.call(prepareSpeakerFiles,dir))return false
    }else if(exists!=='YES')return false
    const status=await scope.call(speakerRun,dir,'status')
    if(!status.ok&&status.error!=='unsupported')return false
    if(!status.ok)return !pending&&await resetAudioResidueClear(scope)
    // Restore also cancels opt-in repair intent; status alone is not a cleanup receipt.
    const restored=await scope.call(speakerRun,dir,'restore')
    if(!restored.ok||restored.route!=='ready')return false
    return true
}
async function resetCleanup(dir,scope=resetOperationScope()){
    const {sh,load}=scope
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
[ ! -L assets ] && [ ! -L assist ] || exit 1
for f in assets/speaker-control.sh assets/speaker-route assets/awake-helper assets/power-key-check assets/pen-tip-guard; do
    [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1
done
# Keep session history/diagnostics; validate every candidate before deleting.
if [ -d assist ]; then
    for f in assist/psassist assist/ca.pem assist/pid assist/control assist/renew.ack assist/transport.new assist/transport.status assist/awake-helper; do
        [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1
    done
fi
rm -f ${files} || exit 1
for f in assets/speaker-control.sh assets/speaker-route assets/awake-helper assets/power-key-check assets/pen-tip-guard; do rm -f "$f" || exit 1; done
if [ -d assist ]; then
    for f in assist/psassist assist/ca.pem assist/pid assist/control assist/renew.ack assist/transport.new assist/transport.status assist/awake-helper; do rm -f "$f" || exit 1; done
fi
echo CLEAN`)==='CLEAN'
}
const RESET_FEATURES={marker:['startup','touchGain','gpu','hooks','mount','assist','awake','audio','fps','powerKey','penTip'],prepare:['startup','touchGain','gpu','hooks','mount','assist','awake','audio','fps','powerKey','penTip'],touchGain:['touchGain'],helpers:['startup','gpu','mount','fps'],gpu:['gpu'],hooks:['startup'],mount:['mount'],assist:['assist'],awake:['awake'],audio:['audio'],fps:['fps'],powerKey:['powerKey'],penTip:['penTip'],cleanup:['resources'],finalize:['startup']}
const _resetFlights=new Map()
function resetReport(page,report){
    report.pendingFeatures=Array.from(new Set(report.failed.concat(report.skipped).reduce((out,item)=>out.concat(RESET_FEATURES[item.key]||['resources']),[])))
    page.resetReport=report;page.resetBlocked=!report.ok
    page.resetStep=report.ok?'':report.step
    if(!report.ok)page.persistNote='还原尚未完成：'+report.step+'，请保留APP；可从全部还原重试'
    return report
}
function resetFailure(page,key,step,reason,pending=false){
    return resetReport(page,{ok:false,step,done:[],failed:[{key,step,reason}],skipped:[],pendingFeatures:[],resumeFrom:key,...(pending?{pending:true}:{})})
}
// A deadline reports an unfinished operation, never cancellation or success.
// Its mutex survives until the original promise settles; no following stage runs.
async function resetObserve(promise,milliseconds){
    const result=Promise.resolve(promise).then(value=>({value}),error=>({error}))
    if(typeof setTimeout!=='function')return result
    let timer
    try{return await Promise.race([result,new Promise(resolve=>{timer=setTimeout(()=>resolve({pending:true}),milliseconds)})])}
    finally{if(typeof clearTimeout==='function')clearTimeout(timer)}
}
async function completeReset(page){
    const dir=page.dir
    if(_resetFlights.has(dir)||(typeof _awakeResetting!=='undefined'&&_awakeResetting.has(dir))){
        if(page.resetReport&&page.resetReport.pending){page.resetBlocked=true;return page.resetReport}
        return resetFailure(page,'marker','还原操作尚未结束','仍有原生任务或准备任务在进行，结束前不会再次执行',true)
    }
    const flight={retain:false,closed:false}
    _resetFlights.set(dir,flight)
    if(typeof _awakeResetting!=='undefined')_awakeResetting.add(dir)
    const release=()=>{
        if(_resetFlights.get(dir)!==flight)return
        _resetFlights.delete(dir)
        if(typeof _awakeResetting!=='undefined')_awakeResetting.delete(dir)
    }
    page.resetBlocked=true;page._sleepVersion=(page._sleepVersion||0)+1;page._silentRead=(page._silentRead||0)+1;page._penTipRead=(page._penTipRead||0)+1
    try{
        if(!dir)return resetFailure(page,'marker','存储目录不可用','尚未取得本应用的数据目录')
        // Persist intent before waiting for a writer that might never return.
        const marker=Promise.resolve().then(()=>save(dir,'reset.pending','1'))
        const written=await resetObserve(marker,12000)
        if(written.pending){flight.retain=true;marker.then(release,release);return resetFailure(page,'marker','写入停用标记尚未结束','存储任务仍在进行',true)}
        if(written.error||!written.value)return resetFailure(page,'marker','无法写入停用标记','停用标记未确认，保留全部恢复凭据')
        const preparing=[]
        if(typeof _awakePreparing!=='undefined'&&_awakePreparing.has(dir))preparing.push(_awakePreparing.get(dir))
        if(typeof _speakerPreparing!=='undefined'&&_speakerPreparing.has(dir))preparing.push(_speakerPreparing.get(dir))
        if(typeof _penTipPreparing!=='undefined'&&_penTipPreparing.has(dir))preparing.push(_penTipPreparing.get(dir))
        if(preparing.length){
            const settled=Promise.all(preparing.map(p=>Promise.resolve(p).catch(()=>false)))
            const waited=await resetObserve(settled,3000)
            if(waited.pending){flight.retain=true;settled.then(release,release);return resetFailure(page,'prepare','等待原有辅助资源准备结束','准备任务仍在进行；未执行清理，可待其结束后重试',true)}
        }
        flight.release=release
        return await completeResetWork(page,true,flight)
    }finally{if(!flight.retain)release()}
}
async function resetTouchGain(dir,scope=resetOperationScope()){
    if(typeof disableTouchGain!=='function'||disableTouchGain())return true
    // A missing module is not evidence of a live hook. Accept only a process
    // whose readable maps prove no touch library is loaded; otherwise retain it.
    return await scope.call(sh,`p=$(pidof miniapp);case "$p" in ''|*[!0-9]*) exit 1;;esac
[ -r /proc/$p/maps ] || exit 1
awk '$0 ~ /libjsapi_touch_gain[^/ ]*\\.so/ {seen=1} END{if(seen)print "TOUCH_LOADED";else print "TOUCH_NOT_LOADED"}' /proc/$p/maps || exit 1`)==='TOUCH_NOT_LOADED'
}
async function completeResetWork(page,invalidated=false,flight){
    // Keep the legacy callable entry serialized as well.
    if(!flight)return completeReset(page)
    const dir=page.dir,done=[],failed=[],skipped=[],states={}
    const report={ok:false,step:'',done,failed,skipped,pendingFeatures:[]}
    const step=async(key,name,fn,deps=[])=>{
        const blocked=deps.filter(dep=>states[dep]!==true)
        if(blocked.length){skipped.push({key,step:name,reason:'前置步骤未完成：'+blocked.join(',')});states[key]=false;return}
        page.resetStep=name;page.message='正在'+name+'…';page.stage=Math.min(92,8+done.length*7)+'%'
        // Scope is local: never replace the shared shell or its startup guard.
        const scope=resetOperationScope()
        const work=Promise.resolve().then(()=>fn(scope))
        const result=await resetObserve(work,12000)
        if(result.pending){
            scope.close();flight.retain=true;flight.closed=true
            work.then(flight.release,flight.release)
            failed.push({key,step:name,reason:'操作尚未结束；保留互斥锁和恢复凭据，结束前不可再次还原'})
            report.pending=true;states[key]=false;return
        }
        const value=result.value,ok=!result.error&&(value===true||(value&&value.ok===true))
        states[key]=!!ok
        if(ok)done.push(name)
        else failed.push({key,step:name,reason:result.error?'操作异常，保留恢复凭据':value&&value.reason||'资源释放未确认，保留恢复凭据'})
    }
    const stages=[
        ['touchGain','关闭滑动增强',s=>resetTouchGain(dir,s)],
        ['helpers','停止后台保持',s=>resetStopHelpers(dir,s)],
        ['gpu','核实 GPU 恢复',s=>resetGpuReceipt(dir,s),['helpers']],
        ['hooks','移除开机入口',s=>resetHooks(dir,s)],
        ['mount','解除配置挂载',s=>s.call(clearCfgMount,dir),['helpers']],
        ['assist','结束开发者协助',s=>resetAssist(dir,s)],
        ['awake','解除系统保活',s=>resetAwake(dir,s)],
        ['audio','恢复扬声器状态',s=>resetAudio(dir,s)],
        ['fps','恢复系统帧率',async s=>{
            const hasTarget=await s.call(load,dir,'target_fps')
            // No ready/native identity prerequisite for independent recovery.
            // A pending target on an unverified board must retain its receipt.
            const safety=nativeSafety(),cls=modelClass(page)
            if(safety.blocked||safety.ready===false)return !hasTarget
            if(!['A','B','C'].includes(cls))return !hasTarget
            return s.call(setLevel,30,cls)
        },['helpers','mount']],
        ['powerKey','核实电源键检测已结束',s=>resetPowerKey(dir,s)],
        ['penTip','关闭智能笔头',s=>resetPenTip(dir,s)]
    ]
    for(const stage of stages){
        if(flight.closed){skipped.push({key:stage[0],step:stage[1],reason:'前一操作尚未结束，暂停后续写入'});continue}
        await step(...stage)
    }
    const controls=stages.map(stage=>stage[0])
    if(!flight.closed)await step('cleanup','清理本应用辅助资源',s=>resetCleanup(dir,s),controls)
    else skipped.push({key:'cleanup',step:'清理本应用辅助资源',reason:'仍有操作在进行，保留所有基线与辅助资源'})
    if(states.cleanup&&!flight.closed)await step('finalize','移除停用标记',s=>s.sh('cd '+quote(dir)+' && [ ! -L reset.pending ] && rm -f reset.pending && echo DONE').then(x=>x==='DONE'),['cleanup'])
    else skipped.push({key:'finalize',step:'移除停用标记',reason:'尚未核实全部资源已释放，保留 reset.pending'})
    if(failed.length||skipped.length){
        const first=failed[0]||skipped[0];report.step=first.step;report.resumeFrom=first.key
        return resetReport(page,report)
    }
    page.sleepNativeStatus=null;page.sleepCompatibility=null;page._awakeCompatibilityChecked=false;page._sleepCompatibilityTransient=false
    page._awakeMigrationChecked=false;page._awakeBootUpdated=false;page._sleepNextRead=0;page._sleepNeedsRead=true
    page.sleepAvailable=false;page.penTipAvailable=false;page.silentAvailable=false
    page.touchGainEnabled=false;page.touchGainFactor=2.9;page.touchGainState='已关闭';page.resetBlocked=false;page.persistent=false;page.hasHook=false;page.extreme=false;page.sleepEnabled=false;page.sleepState='已关闭';page.penTipEnabled=false;page.penTipState='已关闭';page.silent=false;page.silentState='已关闭';page.fps=30;page.savedFps=0;page.appliedFps=30
    page.persistState='已关闭';page.persistNote='系统调整已解除，可安全停用或卸载APP'
    report.ok=true;report.step='';return resetReport(page,report)
}
function resetOperationScope(){
    let open=true
    const call=async(fn,...args)=>{if(!open)throw Error('reset-pending');const value=await fn(...args);if(!open)throw Error('reset-pending');return value}
    return {call,sh:command=>call(sh,command),load:(dir,file)=>call(load,dir,file),close:()=>{open=false}}
}

async function resetPenTip(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    if(!dir)return false
    const exists=await sh('if [ -f '+quote(dir+'/assets/pen-tip-guard')+' ]; then echo PRESENT; else echo ABSENT; fi')
    if(exists==='ABSENT')return true
    if(exists!=='PRESENT')return false
    const r=await scope.call(penTipRun,dir,'disable')
    return r.ok&&!r.enabled&&!r.protected
}

async function resetPowerKey(dir,scope=resetOperationScope()){
    const {sh,load}=scope
    if(!dir)return false
    // Retired in 1.1.5. A terminal receipt must not require its removed binary.
    return await sh(`cd ${quote(dir)} || exit 1
[ ! -L power-key-check ] || exit 1
if [ ! -e power-key-check ]; then echo CLEAN; exit 0; fi
[ -d power-key-check ] || exit 1
cd power-key-check || exit 1
for f in state lock; do [ ! -L "$f" ] && [ ! -d "$f" ] || exit 1; done
exec 8>lock || exit 1
flock -n 8 || exit 1
if [ -f state ]; then
    read -r signature token nonce receipt_boot owner owner_start watcher watcher_start born tick state reason extra < state || exit 1
    [ "$signature" = PK1 ] && [ -z "$extra" ] || exit 1
    case "$token:$nonce" in *[!0-9a-f:]*|:*|*:) exit 1;; esac
    [ "${'$'}{#token}" = 32 ] && [ "${'$'}{#nonce}" = 32 ] || exit 1
    case "$receipt_boot" in ????????-????-????-????-????????????) ;; *) exit 1;; esac
    case "$owner:$owner_start:$watcher:$watcher_start:$born:$tick" in *[!0-9:]*|:*|*:) exit 1;; esac
    [ "$owner" -gt 1 ] && [ "$watcher" -gt 1 ] && [ "$owner_start" -gt 0 ] && [ "$watcher_start" -gt 0 ] || exit 1
    case "$state" in listening|passed|canceled|expired|stale|failed) ;; *) exit 1;; esac
    current_boot=$(cat /proc/sys/kernel/random/boot_id) || exit 1
    if [ "$receipt_boot" = "$current_boot" ]; then
        # Match starttime, not a potentially reused PID. Never signal an unknown process.
        if [ -r "/proc/$watcher/stat" ]; then
            statline=$(cat "/proc/$watcher/stat") || exit 1
            fields=${'$'}{statline##*) }
            set -- $fields
            [ "$#" -ge 20 ] || exit 1
            shift 19
            [ "$1" != "$watcher_start" ] || exit 1
        fi
    fi
    rm -f state || exit 1
fi
echo CLEAN`)==='CLEAN'
}

async function recoverPendingReset(page){
    if(!page.dir)return false
    const marker=await sh('if [ -e '+quote(page.dir+'/reset.pending')+' ] || [ -L '+quote(page.dir+'/reset.pending')+' ]; then echo RESET_PENDING; else echo RESET_CLEAR; fi')
    if(marker==='RESET_CLEAR')return true
    // Startup is read-only: opening the app must never restore audio, cancel
    // sessions or repeat a previously authorized destructive action.
    if(page.resetReport&&!page.resetReport.ok){page.resetBlocked=true;return false}
    resetFailure(page,'marker',marker==='RESET_PENDING'?'上次全部还原尚未完成':'停用标记读取未确认',marker==='RESET_PENDING'?'已暂停自动重新应用；请阅读提示并明确确认全部还原后继续':'读取结果未知，保留所有恢复凭据')
    return false
}

async function resetRetireHelper(dir,name,scope=resetOperationScope()){
    const {sh,load}=scope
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

function recoveryResetSeconds(page){return page.resetBlocked===true&&(page._resetPendingVerified===true||page.resetReport&&page.resetReport.ok===false&&!page.resetReport.pending&&page.resetReport.done&&page.resetReport.done.length>0)?1:10}
function recoveryCanvas(page){
    try{
        if(typeof $falcon==='undefined'||typeof $falcon.getScreenInfo!=='function')return false
        let screen=$falcon.getScreenInfo();if(typeof screen==='string')screen=JSON.parse(screen)
        if(screen&&screen.screen)screen=screen.screen
        const w=Number(screen&&screen.width),h=Number(screen&&screen.height)
        if(!Number.isInteger(w)||!Number.isInteger(h)||w<200||h<200||w>8192||h>8192)return false
        page.sw=w;page.sh=h;return true
    }catch(_){return false}
}
async function recoveryRead(command,seconds=3){
    const base=sh._startupBase||sh
    let timer
    try{return await Promise.race([base('timeout -k 1 '+seconds+' sh -c '+quote(command)),new Promise(resolve=>{timer=setTimeout(()=>resolve(''),(seconds+1)*1000)})])}
    catch(_){return ''}finally{clearTimeout(timer)}
}
const _startupMutationFlights=new Map()
function startupReadOnlyCommand(command){
    const text=String(command||'').trim()
    if(typeof MONITOR!=='undefined'&&text===MONITOR)return true
    if(typeof NATIVE_IDENTITY_CMD!=='undefined'&&text===NATIVE_IDENTITY_CMD.trim())return true
    if(/^(?:cat|head(?: -c [0-9]+)?) '[A-Za-z0-9_/. -]+' 2>\/dev\/null(?: \|\| true)?$/.test(text))return true
    if(/^cat \/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data\/[A-Za-z0-9_.-]+ 2>\/dev\/null \|\| true$/.test(text))return true
    if(text==='cat /etc/miniapp/resources/cfg.json 2>/dev/null || cat /userdata/miniapp/resources/cfg.json 2>/dev/null')return true
    if(text==='cat /proc/device-tree/model 2>/dev/null | tr -d "\\000"')return true
    if(/^get_pcba_version 2>\/dev\/null \| head -1$/.test(text))return true
    if(/^if \[ -e '[A-Za-z0-9_/. -]+\/reset\.pending' \] \|\| \[ -L '[A-Za-z0-9_/. -]+\/reset\.pending' \]; ?then echo RESET_PENDING; ?else echo RESET_CLEAR; ?fi$/.test(text))return true
    return false
}
function startupTrackShell(dir,work,readonly){
    if(readonly)return work
    let entries=_startupMutationFlights.get(dir)
    if(!entries){entries=new Set();_startupMutationFlights.set(dir,entries)}
    const key={};entries.add(key)
    return work.finally(()=>{entries.delete(key);if(!entries.size)_startupMutationFlights.delete(dir)})
}
function recoveryMutationActive(dir){return _recoveryRepairFlights.has(dir)||_startupMutationFlights.has(dir)||(typeof _resetFlights!=='undefined'&&_resetFlights.has(dir))}
const _recoveryRepairFlights=new Map()
function recoveryMutation(dir,command){
    if(_recoveryRepairFlights.has(dir))return _recoveryRepairFlights.get(dir)
    const base=sh._startupBase||sh
    const work=Promise.resolve().then(()=>base('timeout -k 1 8 sh -c '+quote(command))).catch(()=> '').finally(()=>{if(_recoveryRepairFlights.get(dir)===work)_recoveryRepairFlights.delete(dir)})
    _recoveryRepairFlights.set(dir,work)
    return work
}
const RECOVERY_PREFERENCES=['layout_mode','touch_gain_factor','touch_gain_seen','silent_seen','sleep_seen','pen_tip_seen','ann_seen']
function recoveryDirectoryCommand(dir){return `# PS117_RECOVERY_DIRECTORY
D=${quote(dir)}
[ -d "$D" ] && [ ! -L "$D" ] && [ "$(readlink -f "$D")" = "$D" ] || exit 1
[ "$(stat -c '%u' "$D")" = 0 ] || exit 1
mode=$(stat -c '%a' "$D");case "$mode" in ''|*[!0-7]*) exit 1;;esac
[ "$((0$mode & 0022))" = 0 ] || exit 1
[ -w "$D" ] && echo DIRECTORY_WRITABLE || echo DIRECTORY_READONLY`}
function recoveryPreferenceCommand(dir){return `# PS117_RECOVERY_PREFERENCES
D=${quote(dir)}
[ -d "$D" ] && [ ! -L "$D" ] && [ "$(readlink -f "$D")" = "$D" ] || exit 1
[ "$(stat -c '%u' "$D")" = 0 ] || exit 1
mode=$(stat -c '%a' "$D");case "$mode" in ''|*[!0-7]*) exit 1;;esac
[ "$((0$mode & 0022))" = 0 ] || exit 1
for f in ${RECOVERY_PREFERENCES.join(' ')};do
 [ ! -e "$D/$f" ] && [ ! -L "$D/$f" ] && continue
 [ ! -L "$D/$f" ] && [ -f "$D/$f" ] && [ -r "$D/$f" ] || exit 1
 [ "$(stat -c '%h' "$D/$f")" = 1 ] && [ "$(stat -c '%u' "$D/$f")" = 0 ] || exit 1
 bytes=$(stat -c '%s' "$D/$f");case "$bytes" in ''|*[!0-9]*) exit 1;;esac
 [ "$bytes" -le 4096 ] || exit 1
 echo PREFERENCE=$f
 head -c 4096 "$D/$f" | base64;echo
 done
echo PREFERENCES_END`}
function recoveryRepairCommand(dir){return `# PS117_RECOVERY_REPAIR
D=${quote(dir)}
[ -d "$D" ] && [ ! -L "$D" ] && [ "$(readlink -f "$D")" = "$D" ] || exit 1
[ "$(stat -c '%u' "$D")" = 0 ] || exit 1
mode=$(stat -c '%a' "$D");case "$mode" in ''|*[!0-7]*) exit 1;;esac
[ "$((0$mode & 0022))" = 0 ] || exit 1
# Only non-control preferences move. Receipts, native baselines, runtime flags,
# hooks, history and reset.pending stay intact so unfinished cleanup remains real.
for f in ${RECOVERY_PREFERENCES.join(' ')};do
 [ ! -e "$D/$f" ] && [ ! -L "$D/$f" ] && continue
 [ ! -L "$D/$f" ] && [ -f "$D/$f" ] && [ -r "$D/$f" ] || exit 1
 [ "$(stat -c '%h' "$D/$f")" = 1 ] && [ "$(stat -c '%u' "$D/$f")" = 0 ] || exit 1
 bytes=$(stat -c '%s' "$D/$f");case "$bytes" in ''|*[!0-9]*) exit 1;;esac
 [ "$bytes" -le 65536 ] || exit 1
done
umask 077
B=$(mktemp -d "$D/recovery-backup.XXXXXX") || exit 1
chmod 700 "$B" || exit 1
for f in ${RECOVERY_PREFERENCES.join(' ')};do
 [ ! -e "$D/$f" ] && continue
 cp -p "$D/$f" "$B/$f" && cmp -s "$D/$f" "$B/$f" || exit 1
done
for f in ${RECOVERY_PREFERENCES.join(' ')};do
 [ ! -e "$D/$f" ] && continue
 # Recheck the copy immediately before moving an unchanged source.
 [ ! -L "$D/$f" ] && [ -f "$D/$f" ] && [ "$(stat -c '%h' "$D/$f")" = 1 ] && cmp -s "$D/$f" "$B/$f" || exit 1
 mv "$D/$f" "$B/$f.original" || exit 1
done
printf '%s\n' PREFS_BACKED_UP "$B"`}

const RECOVERY_METHODS={
    enterRecovery(reason){
        if(this.dead)return false
        recoveryCanvas(this)
        this.recoveryMode=true;this.recoveryReadOnly=true;this.repairConfirmed=false;this.recoveryStage=reason||'初始化未确认'
        this.startupScreen=false;this.clearStartupScreenTimers();this.cancelPick();this.stopDrive()
        this._nativeState=null;this.recoveryIdentityReady=false
        if(typeof _nativeEpoch!=='undefined')_nativeEpoch++
        if(typeof _nativeSafety!=='undefined')_nativeSafety={ready:false,allowed:false,blocked:true,cls:'未知',reason:'recovery-mode',message:'恢复模式中尚未核验原生接口。'}
        this.dismiss()
        return true
    },
    async inspectRecovery(){
        if(this.dead||this.recoveryBusy)return false
        this.recoveryBusy=true
        const token=this._recoveryEpoch=(this._recoveryEpoch||0)+1
        const live=()=>!this.dead&&this._recoveryEpoch===token
        try{
            const dir=dataPath();this.dir=dir
            const writable=dir?await recoveryRead(recoveryDirectoryCommand(dir)):''
            if(!live())return false
            this.recoveryDataWritable=writable==='DIRECTORY_WRITABLE'
            const board=await recoveryRead('get_pcba_version 2>/dev/null | head -1')
            const dt=await recoveryRead('head -c 512 /proc/device-tree/model 2>/dev/null | tr -d "\\000"')
            if(!live())return false
            this.recoveryIdentityReady=!!String(board||dt).trim()
            this._recoveryIdentity={board:String(board||''),dt:String(dt||'')}
            const marker=dir?await recoveryRead('if [ -e '+quote(dir+'/reset.pending')+' ] || [ -L '+quote(dir+'/reset.pending')+' ];then echo RESET_PENDING;else echo RESET_CLEAR;fi'):''
            if(!live())return false
            this.resetBlocked=marker!=='RESET_CLEAR';this._resetPendingVerified=marker==='RESET_PENDING'
            const failed=this.resetReport&&Array.isArray(this.resetReport.failed)?this.resetReport.failed.map(x=>x.step||x.key).join('、'):this.resetStep
            this.recoveryDetails='应用数据目录：'+(!dir?'尚未识别':this.recoveryDataWritable?'可读写':writable==='DIRECTORY_READONLY'?'只读':'访问未确认')+'\n设备身份：'+(this.recoveryIdentityReady?'已读取':'未读取')+'\n未完成还原：'+(this.resetBlocked?'存在或尚未确认':'未发现标记')+(failed?'\n未完成步骤：'+failed:'')+'\n修复偏好只处理界面和选项，不代表系统控制已还原。'
            return !!dir&&!!writable
        }catch(_){if(live())this.recoveryDetails='诊断读取未完成，可重试；不会自动删除状态或恢复扬声器。';return false}
        finally{if(live())this.recoveryBusy=false}
    },
    openRecovery(){this.enterRecovery(this.initError||this.resetStep||'维护与数据恢复');return this.inspectRecovery()},
    async showRecoveryReport(){
        if(this.dead||this.recoveryBusy)return false
        this.recoveryBusy=true
        try{
            const dir=dataPath();this.dir=dir
            if(!dir){this.recoveryDetails='无法识别应用数据目录；未读写用户文件。';return false}
            const raw=await recoveryRead(recoveryPreferenceCommand(dir))
            const files=String(raw).split('\n').filter(x=>x.startsWith('PREFERENCE=')).map(x=>x.slice(11)).filter(x=>RECOVERY_PREFERENCES.includes(x))
            this.recoveryDetails='读取阶段：'+(this.recoveryStage||'未确认')+'\n偏好文件：'+(files.length?files.join('、'):'未读到或读取失败')+'\n'+this.recoveryReportText(this.resetReport)
            return raw.includes('PREFERENCES_END')
        }finally{this.recoveryBusy=false}
    },
    enterReadOnlyHome(){
        if(this.dead||this.recoveryBusy||this.busy||this._resetRunning)return false
        this.recoveryMode=false;this.recoveryReadOnly=true;this.repairConfirmed=false;this.startupScreen=false;this.dismiss()
        this.recoveryStage='仅浏览与诊断：系统控制及自动恢复暂停，未完成还原不会被当成成功。'
        return true
    },
    closeRecovery(){if(this.ready&&!this._initFailed&&!this.resetBlocked){this.recoveryMode=false;this.recoveryReadOnly=false;this.dismiss();this.resume();return true}this.recoveryStage='常规初始化或未完成还原尚未确认，请选择重试、修复偏好或全部还原。';return false},
    cancelPreferenceRepair(){this.repairConfirmed=false},
    requestPreferenceRepair(){
        if(this.dead||this.recoveryBusy||this.busy||this._resetRunning)return false
        this.repairConfirmed=false
        this.recoveryStage='确认备份并修复偏好？只移动已保存的界面方向、触控倍率及阅读偏好；帧率、机型与系统恢复凭据不动；不取消静音、不清空历史。'
        this.repairConfirmed=true
        return true
    },
    async repairPreferences(){
        if(!this.repairConfirmed||this.dead||this.recoveryBusy||this.busy||this._resetRunning)return false
        const existingDir=dataPath()
        if(recoveryMutationActive(existingDir)){this.recoveryStage='前一次偏好修复尚未结束，不会重复操作。';return false}
        this.repairConfirmed=false;this.recoveryBusy=true
        try{
            if(this._startupWorkPending){this.recoveryStage='旧初始化仍在收束；偏好尚未移动，稍后可重试。';return false}
            const dir=dataPath();if(!dir){this.recoveryStage='无法确认应用目录，未修改数据。';return false}
            const work=recoveryMutation(dir,recoveryRepairCommand(dir))
            let timer
            const out=await Promise.race([work,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),10000)})]).finally(()=>clearTimeout(timer))
            if(this.dead)return false
            if(out===null){this.recoveryStage='备份修复仍在收束，已保持互斥。可以查看报告，但不会同时重试或执行全部还原。';return false}
            if(!out.startsWith('PREFS_BACKED_UP\n')){this.recoveryStage='修复未完成。原件或已创建的备份均保留；路径、权限或文件异常没有被强行覆盖。';return false}
            this.recoveryStage='偏好已备份，重新读取后将采用缺省界面选项。系统控制状态和未完成还原标记保持不变。'
            this.recoveryDetails='备份位置：'+out.split('\n')[1]
            return true
        }finally{this.recoveryBusy=false}
    },
    async prepareRecoveryReset(){
        if(this.dead||this.recoveryBusy||this.busy||this._resetRunning)return false
        if(!this.recoveryMode)this.enterRecovery('准备全部还原')
        if(recoveryMutationActive(dataPath())){this.recoveryStage='偏好修复尚未结束，全部还原等待其收束。';return false}
        if(this._startupWorkPending){this.recoveryStage='旧初始化操作尚未结束，先等待它收束；诊断仍可查看，不会并行清理。';return false}
        await this.inspectRecovery()
        if(this.dead||!this.recoveryDataWritable){this.recoveryStage='数据目录尚未确认可写，不能安全保存还原停点；请查看诊断。';return false}
        this._resetAuthorized=false
        const identity=this._recoveryIdentity||{}
        if(identity.board||identity.dt){
            let timer,expired=false
            const identityEpoch=this._recoveryEpoch
            try{
                const result=await Promise.race([initNativeSafety(identity.board,identity.dt),new Promise(resolve=>{timer=setTimeout(()=>{expired=true;resolve(null)},3500)})])
                if(this.dead||this._recoveryEpoch!==identityEpoch)return false
                if(expired||!result){
                    if(typeof _nativeEpoch!=='undefined')_nativeEpoch++
                    if(typeof _nativeSafety!=='undefined')_nativeSafety={ready:false,allowed:false,blocked:true,cls:'未知',reason:'recovery-identity-timeout',message:'原生身份核验超时，帧率恢复保持待确认。'}
                    this._nativeState=null
                }else this._nativeState=result
            }finally{clearTimeout(timer)}
            this.autoClass=detectModel(identity.board,identity.dt);this.modelMode='auto'
        }
        this.resetLeft=recoveryResetSeconds(this);this._resetDue=Date.now()+this.resetLeft*1000
        this.action='reset';this.show('confirm',CONFIRM.reset[0],CONFIRM.reset[1])
        const tick=()=>{if(this.dead||!this.visible||this.modal!=='confirm'||this.action!=='reset')return;this.resetLeft=Math.max(0,Math.ceil((this._resetDue-Date.now())/1000));if(this.resetLeft)this.later('resetTimer',tick,100)}
        this.later('resetTimer',tick,100)
        return true
    },
    recoveryReportText(result){
        const done=result&&Array.isArray(result.done)?result.done:[]
        const failed=result&&Array.isArray(result.failed)?result.failed:[]
        return '已完成：'+(done.length?done.join('、'):'暂无')+'\n未完成：'+(failed.length?failed.map(x=>x.step||x.reason||x.key).join('、'):result&&result.step||'待核验')+'\n尚未确认清理的控制继续受保护；可以返回恢复页诊断、修复偏好或重试，不必反复重启。'
    }
}

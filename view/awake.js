const AWAKE_ROOT=dir=>dir+'/power'
function parseAwake(raw){
    try{
        const r=JSON.parse(String(raw||''))
        if(!r||typeof r.ok!=='boolean'||typeof r.protected!=='boolean')return {ok:false,reason:'invalid-response'}
        return {ok:r.ok,protected:r.protected,user:r.user===true,assist:r.assist===true,reason:typeof r.reason==='string'?r.reason:'',profile:typeof r.profile==='string'?r.profile:'unsupported',servicePid:Number.isInteger(r.service_pid)?r.service_pid:0}
    }catch(_){return {ok:false,reason:'invalid-response'}}
}
async function prepareAwake(dir){
    if(!dir)return false
    const base=dir.replace(/\/data$/,''),active=typeof $workspace==='string'&&/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/[ab]$/.test($workspace.replace(/\/+$/,''))?$workspace.replace(/\/+$/,''):''
    const sources=[active,base+'/a',base+'/b'].filter(Boolean).map(quote).join(' ')
    return await sh(`umask 077
mkdir -p ${dir}/power ${dir}/assets || exit 1
[ ! -L ${dir}/power ] && [ ! -L ${dir}/assets ] && chmod 700 ${dir}/power || exit 1
for n in awake-helper awake-helper.next; do [ ! -L ${dir}/assets/$n ] && [ ! -d ${dir}/assets/$n ] || exit 1; done
source=
for p in ${sources}; do if [ -f "$p/assets/awake-helper" ]; then source=$p/assets/awake-helper; break; fi; done
[ -n "$source" ] || exit 1
if [ -f ${dir}/assets/awake-helper ] && cmp -s "$source" ${dir}/assets/awake-helper; then chmod 700 ${dir}/assets/awake-helper && echo READY; exit; fi
cp "$source" ${dir}/assets/awake-helper.next && chmod 700 ${dir}/assets/awake-helper.next && mv -f ${dir}/assets/awake-helper.next ${dir}/assets/awake-helper && echo READY`)==='READY'
}
async function awakeRun(dir,action){
    if(!dir||!['status','probe','user-on','user-off','maintain','reset'].includes(action))return {ok:false,reason:'invalid-action'}
    return parseAwake(await sh('timeout -k 1 6 '+quote(dir+'/assets/awake-helper')+' '+action+' '+quote(AWAKE_ROOT(dir))+' 2>/dev/null || true'))
}
function applySleepStatus(page,state){
    page.sleepEnabled=state.ok&&state.user&&state.protected
    page.sleepAvailable=state.ok&&state.profile!=='unsupported'
    page.sleepState=state.ok?(state.user?(state.protected?'已启用':'待恢复'):'已关闭'):'读取失败'
    page.sleepNativeStatus=state
}
async function refreshSleepStatus(page){
    if(!page.dir||page.resetBlocked||page.busy||page.pendingFps||page.dead||!page.visible||page._sleepPolling)return
    page._sleepPolling=true
    const epoch=page.session,version=page._sleepVersion||0
    try{
        const state=await awakeRun(page.dir,'status')
        if(!page.dead&&page.visible&&page.session===epoch&&!page.busy&&!page.pendingFps&&!page.resetBlocked&&(page._sleepVersion||0)===version)applySleepStatus(page,state)
    }finally{page._sleepPolling=false}
}
async function readSleepState(page){
    if(!page.dir||page.resetBlocked){page.sleepEnabled=false;page.sleepAvailable=false;page.sleepState=page.resetBlocked?'待还原':'不可用';return}
    page.sleepSeen=(await load(page.dir,'sleep_seen'))==='1'
    if(!await prepareAwake(page.dir)){page.sleepEnabled=false;page.sleepAvailable=false;page.sleepState='读取失败';return}
    let state=await awakeRun(page.dir,'status')
    const selected=await load(page.dir,'sleep_mode')
    if(!page._awakeMigrationChecked&&state.ok&&(state.user||state.assist||selected==='1')){
        const action=selected==='0'&&state.user?'user-off':selected==='1'&&!state.user?'user-on':'maintain'
        state=await awakeRun(page.dir,action)
        if(state.ok)page._awakeMigrationChecked=true
    }
    applySleepStatus(page,state)
    if(!page._awakeBootUpdated&&state.ok&&state.user&&state.protected){
        if(await syncAwakeBoot(page.dir,true))page._awakeBootUpdated=true
    }
}
function sleepFailureMessage(reason){
 const messages={
  'stock-sleep-mismatch':'原厂深睡脚本与已适配版本不一致，请上传运行日志。',
  'input-config-mismatch':'闲置配置的执行规则发生变化或正在改写，请重试；仍失败时请上传运行日志。',
  'input-handler-mismatch':'原厂输入处理脚本与已适配版本不一致，请上传运行日志。',
  'unreviewed-stock-profile':'原厂电源配置尚未确认，请上传运行日志。',
  'foreign-mount':'原厂休眠入口存在其他挂载，未覆盖。',
  'idle-daemon-missing-ambiguous-or-paused':'闲置守护缺失、存在多个实例或被其他功能暂停，请上传运行日志。',
  'stock-sleep-already-running':'原厂休眠流程正在运行，本次未介入。',
  'another-power-owner':'其他保活进程正在持有控制权，请稍后重试。',
  'not-protected':'保活进程未能确认保护已建立，请重试并上传运行日志。',
  'invalid-response':'保活程序未返回有效状态，请重试并上传运行日志。'
 };
 return messages[reason]||'保活或恢复尚未确认，请重试并上传运行日志。';
}
async function updateSleepState(page,next){
    const dir=page.dir
    if(!dir||page.resetBlocked)return false
    page._sleepVersion=(page._sleepVersion||0)+1
    if(!await prepareAwake(dir)){page.info('系统休眠未更改','无法准备系统保活资源。');return false}
    const before=(await load(dir,'sleep_mode'))==='1'
    // Persist boot intent before enable; failed acquisition rolls it back.
    if(!await save(dir,'sleep_mode',next?'1':'0')){page.info('系统休眠未保存','无法写入应用数据目录。');return false}
    const result=await awakeRun(dir,next?'user-on':'user-off')
    if(!result.ok||(next&&!result.protected)){
        await save(dir,'sleep_mode',before?'1':'0')
        await readSleepState(page)
        const unsupported=result.reason==='unsupported-board'
        if(unsupported&&typeof page.adaptationUnsupported==='function')page.adaptationUnsupported('系统休眠暂不支持','此设备或固件的电源策略尚未适配，未更改原厂策略。')
        else page.info('系统休眠未更改',sleepFailureMessage(result.reason))
        return false
    }
    if(!await syncAwakeBoot(dir,next)){
        const rollback=await awakeRun(dir,before?'user-on':'user-off');const saved=await save(dir,'sleep_mode',before?'1':'0');await readSleepState(page)
        page.info('系统休眠未保存',rollback.ok&&saved?'开机入口尚未确认，本次更改已回退。':'开机入口及回退尚未完全确认，请保留APP并刷新或使用全部还原。');return false
    }
    page.sleepNativeStatus=result
    page.sleepEnabled=next;page.sleepState=next?'已启用':'已关闭';page.sleepAvailable=true
    page.event('setting.change',{setting:'sleep_mode',before,after:next,ok:true})
    return true
}

function awakeBootText(dir){return `#!/bin/sh
# AWAKE113 PenScheduler persistent user selection; no service replay.
D=${quote(dir)}
cd "$D" || exit 1
[ ! -e reset.pending ] && [ ! -L reset.pending ] || exit 0
[ ! -L sleep_mode ] || exit 1
selected=$(cat sleep_mode 2>/dev/null)
[ "$selected" = 1 ] || exit 0
[ -x assets/awake-helper ] && [ ! -L assets/awake-helper ] && [ ! -L power ] || exit 1
# Startup order varies: the stock idle daemon may appear after this hook.
[ ! -L awake-boot.lock ] && [ ! -d awake-boot.lock ] && [ ! -L awake-boot.log ] && [ ! -d awake-boot.log ] || exit 1
umask 077
exec 9>awake-boot.lock || exit 1
flock -n 9 || exit 0
: > awake-boot.log || exit 1
attempt=0
while [ "$attempt" -lt 30 ]; do
    [ ! -e reset.pending ] && [ ! -L reset.pending ] && [ ! -L sleep_mode ] && [ "$(cat sleep_mode 2>/dev/null)" = 1 ] || exit 0
    attempt=$((attempt+1))
    result=$(timeout -k 1 6 assets/awake-helper user-on "$D/power" 9>&- 2>/dev/null)
    printf '%s %s\\n' "$attempt" "$result" >> awake-boot.log
    case "$result" in
        *'"ok":true'*'"protected":true'*'"user":true'*) exit 0;;
        *'"reason":"idle-daemon-missing-ambiguous-or-paused"'*|*'"reason":"input-config-mismatch"'*|*'"reason":"service-starting-or-cleaning"'*) ;;
        *) exit 1;;
    esac
    [ "$attempt" -lt 30 ] && sleep 2
done
exit 1
`}
async function syncAwakeBoot(dir,on){
    const state=await startup(dir)
    if(!state)return false
    if(on){
        const script=awakeBootText(dir)
        if(await sh(`cd ${dir} || exit 1
[ ! -L awake-boot.sh ] && [ ! -d awake-boot.sh ] || exit 1
umask 077; t=$(mktemp ./awake-boot.XXXXXX) || exit 1
printf %s ${quote(script)} > "$t" && sh -n "$t" && chmod 700 "$t" && mv -f "$t" awake-boot.sh && echo READY`)!=='READY')return false
        if(!await editHook(state.hook,dir,true,false,'awake'))return false
        return await sh('test -x '+dir+'/awake-boot.sh && echo READY')==='READY'
    }
    for(const hook of HOOKS){if(!await editHook(hook,dir,false,true,'awake'))return false}
    return await sh('cd '+dir+' && [ ! -L awake-boot.sh ] && rm -f awake-boot.sh && echo REMOVED')==='REMOVED'
}

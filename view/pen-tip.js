const _penTipPreparing=new Map()
async function preparePenTip(dir,forReset=false){
    if(typeof _awakeResetting!=='undefined'&&_awakeResetting.has(dir)&&!forReset)return false
    if(_penTipPreparing.has(dir))return _penTipPreparing.get(dir)
    const pending=preparePenTipFiles(dir);_penTipPreparing.set(dir,pending)
    try{return await pending}finally{if(_penTipPreparing.get(dir)===pending)_penTipPreparing.delete(dir)}
}
async function preparePenTipFiles(dir){
    if(!/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(String(dir||'')))return false
    const base=dir.replace(/\/data$/,''),workspace=typeof $workspace==='string'?$workspace.replace(/\/+$/,''):''
    const sources=[workspace,base+'/a',base+'/b'].filter(p=>/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/[ab]$/.test(p)).map(quote).join(' ')
    return await sh(`umask 077
mkdir -p ${quote(dir+'/assets')} ${quote(dir+'/pen-tip')} || exit 1
[ ! -L ${quote(dir+'/assets')} ] && [ ! -L ${quote(dir+'/pen-tip')} ] && chmod 700 ${quote(dir+'/pen-tip')} || exit 1
for n in pen-tip-guard pen-tip-guard.next; do [ ! -L ${quote(dir+'/assets')}/$n ] && [ ! -d ${quote(dir+'/assets')}/$n ] || exit 1; done
src=
for p in ${sources}; do if [ -f "$p/assets/pen-tip-guard" ] && [ ! -L "$p/assets/pen-tip-guard" ]; then src=$p/assets/pen-tip-guard;break;fi;done
[ -n "$src" ] || exit 1
if [ -f ${quote(dir+'/assets/pen-tip-guard')} ] && cmp -s "$src" ${quote(dir+'/assets/pen-tip-guard')}; then chmod 700 ${quote(dir+'/assets/pen-tip-guard')} && echo READY;exit;fi
cp "$src" ${quote(dir+'/assets/pen-tip-guard.next')} && chmod 700 ${quote(dir+'/assets/pen-tip-guard.next')} || exit 1
restart=0
if [ -x ${quote(dir+'/assets/pen-tip-guard')} ]; then
 old=$(${quote(dir+'/assets/pen-tip-guard')} status ${quote(dir+'/pen-tip')} 2>/dev/null) || exit 1
 case "$old" in *'"enabled":true'*)
  stopped=$(${quote(dir+'/assets/pen-tip-guard')} stop ${quote(dir+'/pen-tip')} 2>/dev/null) || exit 1
  case "$stopped" in *'"ok":true'*'"enabled":false'*) restart=1;; *) exit 1;; esac;;
 esac
fi
mv -f ${quote(dir+'/assets/pen-tip-guard.next')} ${quote(dir+'/assets/pen-tip-guard')} || exit 1
if [ "$restart" = 1 ]; then
 started=$(${quote(dir+'/assets/pen-tip-guard')} start ${quote(dir+'/pen-tip')} 2>/dev/null) || exit 1
 case "$started" in *'"ok":true'*'"enabled":true'*) ;; *) exit 1;; esac
fi
echo READY`)==='READY'
}
async function penTipRun(dir,action){
    const mapped={status:'status',probe:'probe',enable:'start',disable:'stop'}[action]
    if(!mapped||!dir)return {ok:false,available:false,enabled:false,reason:'invalid-action'}
    if(!await preparePenTip(dir,action==='disable'))return {ok:false,available:false,enabled:false,reason:'prepare-failed'}
    try{
        const r=JSON.parse(await sh('timeout -k 1 6 '+quote(dir+'/assets/pen-tip-guard')+' '+mapped+' '+quote(dir+'/pen-tip')+' 2>/dev/null'))
        if(!r||typeof r.ok!=='boolean'||typeof r.enabled!=='boolean'||typeof r.available!=='boolean')throw Error('invalid')
        return r
    }catch(_){return {ok:false,available:false,enabled:false,reason:'invalid-response'}}
}
function penTipBootText(dir){return `#!/bin/sh
# PENTIP115 PenScheduler replay follows the master startup switch.
D=${quote(dir)}
cd "$D" || exit 1
[ ! -e reset.pending ] && [ ! -L reset.pending ] && [ ! -L pen_tip_mode ] || exit 0
[ -x boot.sh ] && [ ! -L boot.sh ] && [ -f boot.sh ] || exit 0
[ "$(cat pen_tip_mode 2>/dev/null)" = 1 ] || exit 0
[ -x assets/pen-tip-guard ] && [ ! -L assets/pen-tip-guard ] && [ ! -L pen-tip ] || exit 1
assets/pen-tip-guard start "$D/pen-tip" >/dev/null 2>&1
`}
async function syncPenTipBoot(dir,on){
    if(on){
        const state=await startup(dir);if(!state)return false
        on=state.active&&(state.match==='1/1'||state.reuse===true)
    }
    if(on){
        const state=await startup(dir);if(!state)return false
        const script=penTipBootText(dir)
        if(await sh(`cd ${quote(dir)} || exit 1
[ ! -L pen-tip-boot.sh ] && [ ! -d pen-tip-boot.sh ] || exit 1
umask 077;t=$(mktemp ./pen-tip-boot.XXXXXX) || exit 1
printf %s ${quote(script)} > "$t" && sh -n "$t" && chmod 700 "$t" && mv -f "$t" pen-tip-boot.sh && echo READY`)!=='READY')return false
        return editHook(state.hook,dir,true,false,'penTip')
    }
    for(const hook of HOOKS){if(!await editHook(hook,dir,false,true,'penTip'))return false}
    return await sh('cd '+quote(dir)+' && [ ! -L pen-tip-boot.sh ] && rm -f pen-tip-boot.sh && echo REMOVED')==='REMOVED'
}
async function updatePenTipState(page,next){
    const dir=page.dir;if(!dir||page.resetBlocked)return false
    const previous=await load(dir,'pen_tip_mode')==='1'
    if(!await save(dir,'pen_tip_mode',next?'1':'0')){page.info('智能笔头未保存','请检查应用存储状态后重试。');return false}
    const result=await penTipRun(dir,next?'enable':'disable')
    if(!result.ok||result.enabled!==next){await save(dir,'pen_tip_mode',previous?'1':'0');page.info('智能笔头未确认','未能确认笔头保护状态，请重试。');return false}
    if(!await syncPenTipBoot(dir,next)){
        const restored=await penTipRun(dir,previous?'enable':'disable');await save(dir,'pen_tip_mode',previous?'1':'0')
        page.info('开机恢复未确认',restored.ok?'本次操作已回退，请重试。':'回退尚未确认，请刷新状态。');return false
    }
    page.penTipEnabled=next;page.penTipAvailable=result.available;page.penTipState=next?'已启用':'已关闭';return true
}

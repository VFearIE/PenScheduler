let _speakerControl
let _speakerPending=false
const _speakerPreparing=new Map()
const SPEAKER_SCRIPT=/*SPEAKER_SOURCE*/null
function speakerControl(){
    if(_speakerControl!==undefined)return _speakerControl
    try{
        const m=require('speaker_control')
        _speakerControl=m&&typeof m.start==='function'&&typeof m.pollResult==='function'?m:null
    }catch(_){_speakerControl=null}
    return _speakerControl
}
async function speakerPrepare(dir){
    if(!dir||!SPEAKER_SCRIPT||(typeof _awakeResetting!=='undefined'&&_awakeResetting.has(dir)))return false
    if(_speakerPreparing.has(dir))return _speakerPreparing.get(dir)
    const pending=prepareSpeakerFiles(dir)
    _speakerPreparing.set(dir,pending)
    try{return await pending}finally{if(_speakerPreparing.get(dir)===pending)_speakerPreparing.delete(dir)}
}
async function prepareSpeakerFiles(dir){
    const active=typeof $workspace==='string'&&/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/[ab]$/.test($workspace.replace(/\/+$/,''))?$workspace.replace(/\/+$/,''):''
    const base=dir.replace(/\/data$/,'')
    const sources=[active,base+'/a',base+'/b'].filter(Boolean).map(quote).join(' ')
    return await sh(`umask 077
mkdir -p ${dir}/assets || exit 1
[ ! -L ${dir}/assets ] && chmod 700 ${dir}/assets || exit 1
for n in speaker-route speaker-route.next speaker-control.sh speaker-control.sh.next; do [ ! -L ${dir}/assets/$n ] && [ ! -d ${dir}/assets/$n ] || exit 1; done
src=
for p in ${sources}; do if [ -f "$p/assets/speaker-route" ]; then src=$p/assets/speaker-route; break; fi; done
[ -n "$src" ] || exit 1
if [ -f ${dir}/assets/speaker-route ] && cmp -s "$src" ${dir}/assets/speaker-route; then
    chmod 700 ${dir}/assets/speaker-route || exit 1
else
    cp "$src" ${dir}/assets/speaker-route.next && chmod 700 ${dir}/assets/speaker-route.next && mv -f ${dir}/assets/speaker-route.next ${dir}/assets/speaker-route || exit 1
fi
if [ -f ${dir}/assets/speaker-control.sh ] && printf %s ${quote(SPEAKER_SCRIPT)} | cmp -s - ${dir}/assets/speaker-control.sh; then
    chmod 700 ${dir}/assets/speaker-control.sh || exit 1
else
    printf %s ${quote(SPEAKER_SCRIPT)} > ${dir}/assets/speaker-control.sh.next && sh -n ${dir}/assets/speaker-control.sh.next && chmod 700 ${dir}/assets/speaker-control.sh.next && mv -f ${dir}/assets/speaker-control.sh.next ${dir}/assets/speaker-control.sh || exit 1
fi
echo READY`)==='READY'
}
function speakerParse(raw){
    const parts=String(raw||'').trim().split(/\s+/)
    if(parts[0]==='error')return {ok:false,error:parts[1]||'command'}
    if(!['ready','blocked','interrupted'].includes(parts[0]))return {ok:false,error:'command'}
    return {ok:true,route:parts[0]}
}
// Read existing runtime state only. Lifecycle owns scheduling and invalidation.
async function refreshSilentStatus(page){
    const eligible=()=>page.ready&&page.dir&&page.visible&&!page.dead&&!page.busy&&!page.pendingFps&&
        !page.resetBlocked&&!page.recoveryMode&&!page.recoveryReadOnly&&!page.startupScreen&&!page.modal
    if(!eligible()||page._silentPolling||_speakerPending||Date.now()<(page._silentNextRead||0))return
    page._silentNextRead=Date.now()+10000
    page._silentPolling=true
    const epoch=page.session,generation=page._pollGeneration||0,dir=page.dir,
        read=page._silentRead=(page._silentRead||0)+1,version=page._silentVersion||0,silent=page.silent
    const live=()=>eligible()&&page.session===epoch&&page.dir===dir&&
        (page._pollGeneration||0)===generation&&page._silentRead===read&&
        (page._silentVersion||0)===version&&page.silent===silent&&!_speakerPending
    try{
        let result
        try{result=await speakerRun(dir,'status')}catch(_){result={ok:false,error:'command'}}
        if(!live())return
        page.silentAvailable=!!result.ok
        page.silent=!!result.ok&&result.route==='blocked'
        // Confirmation describes protection, not persisted intent or audibility.
        page.silentRuntimeConfirmed=page.silent
        page.silentCheckedAt=Date.now()
        page.silentState=result.ok?(result.route==='blocked'?'已启用':result.route==='ready'?(page.silentRequested===true?'未生效':'已关闭'):'保护待恢复'):'状态未确认'
        const observation=JSON.stringify([result.ok,result.route||'unavailable',result.error||'none'])
        if(page._silentEvidenceObservation!==observation){
            page._silentEvidenceObservation=observation
            page.recordSilentEvidence('silent.observation',{enabled:page.silent,ok:!!result.ok,route:result.route||'unavailable',reason:result.error||'none'})
        }
    }finally{page._silentPolling=false}
}
async function speakerRun(dir,action){
    const m=speakerControl()
    if(!m||!dir||!['status','disable','restore'].includes(action))return {ok:false,error:'unsupported'}
    if(_speakerPending)return {ok:false,error:'busy'}
    _speakerPending=true
    try{
        if(!m.start(dir,action))return {ok:false,error:'busy'}
        const due=Date.now()+6000
        while(Date.now()<due){
            const result=m.pollResult()
            if(result!==null&&result!==undefined)return speakerParse(result)
            await new Promise(resolve=>setTimeout(resolve,40))
        }
        return {ok:false,error:'timeout'}
    }catch(_){return {ok:false,error:'command'}}
    finally{_speakerPending=false}
}

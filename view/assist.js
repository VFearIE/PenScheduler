// Standalone controller: import from page assembly before export default.
// No lifecycle auto-start, no shell/technical content in device UI.
// The main page supplies the five-tap entry and dedicated screen markup.
function createAssist(options) {
    const o=options||{}, exec=o.exec, changed=typeof o.changed==='function'?o.changed:()=>{}
    const binary=String(o.binary||''), directory=String(o.directory||''), origin=String(o.origin||'')
    const ca=String(o.ca||'')
    if(typeof exec!=='function' || !/^\/[A-Za-z0-9_./-]+$/.test(binary) || !/^\/[A-Za-z0-9_./-]+$/.test(directory) || !/^https:\/\/[A-Za-z0-9.:-]+$/.test(origin) || (ca&&!/^\/[A-Za-z0-9_./-]+$/.test(ca)))throw Error('assist configuration')
    const quote=s=>"'"+String(s).replace(/'/g,"'\\''")+"'"
    let shown=false, timer=null, busy=false, epoch=0, operation=0, startingUntil=0, cancelling=false, renewing=false
    let startTask=null, renewTask=null, cancelActive=false
    let current={connected:false,code:'',status:'未连接',remaining:0,pairing:'',pending:false}
    const emit=next=>{current={...current,...next};changed({...current});return {...current}}
    const ended=()=>{startingUntil=0;cancelling=false;return emit({connected:false,code:'',remaining:0,pairing:'',pending:false,status:'未连接'})}
    const pause=()=>new Promise(resolve=>setTimeout(resolve,500))
    async function untilSettled(task){
        let deadline
        try{return await Promise.race([task,new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('assist timeout')),20000)})])}
        finally{clearTimeout(deadline)}
    }
    const invoke=async action=>String(await exec(quote(binary)+' '+action+' '+quote(directory)+(action==='start'?' '+quote(origin)+(ca?' '+quote(ca):''):''))).trim()
    function parse(raw){
        const r=raw.split('\n')
        if(r[0]!=='PSA1'||r.length!==5||!['connecting','connected','reconnecting'].includes(r[1])||!/^\d{6}$/.test(r[2])||!/^\d{1,5}$/.test(r[3])||+r[3]>7200||!['paired','waiting','code_expired'].includes(r[4]))return null
        const status=r[1]==='reconnecting'?'正在重连':r[4]==='paired'?'开发者已连接':r[4]==='code_expired'?'配对码已过期':'服务器已连接'
        return {connected:true,code:r[2],remaining:+r[3],pairing:r[4],status,pending:false}
    }
    async function refresh(){
        const n=epoch
        try{
            const raw=await untilSettled(invoke('status'))
            if(n!==epoch)return {...current}
            const state=parse(raw)
            if(cancelling&&raw==='ENDED'&&!startTask&&!renewTask)ended()
            else if(cancelling)emit({connected:false,code:'',remaining:0,pairing:'',pending:true,status:'正在断开'})
            else if(state){startingUntil=0;emit({...state,pending:renewing,status:renewing?'正在续期':state.status})}
            else if(raw==='CONNECTING'||(raw==='ENDED'&&Date.now()<startingUntil))emit({pending:true,status:'正在连接'})
            else if(raw==='ENDED')ended()
            else emit({status:cancelling?'断开未确认，请重试':'连接状态读取失败'})
        }catch(_){if(n===epoch)emit({status:cancelling?'断开未确认，请重试':current.connected?'正在重连':'连接状态读取失败'})}
        return {...current}
    }
    async function tick(){
        clearTimeout(timer);timer=null
        if(!shown)return
        await refresh()
        if(shown)timer=setTimeout(tick,1000)
    }
    return {
        state:()=>({...current}),
        // Called only after version five-tap navigation. Reads existing daemon; never starts one.
        open(){shown=true;epoch++;clearTimeout(timer);return tick()},
        // Hide/back/app death do not revoke this explicitly authorized detached session.
        close(){shown=false;epoch++;clearTimeout(timer);timer=null},
        async generate(){
            if(busy||startTask||renewTask||current.connected||current.pending)return false
            const n=++operation
            busy=true;epoch++;emit({pending:true,status:'正在连接'})
            try{
                const task=startTask=invoke('start')
                const clear=()=>{if(startTask===task)startTask=null}
                task.then(clear,clear)
                const r=await untilSettled(task)
                if(n!==operation)return false
                if(r!=='STARTED'&&r!=='ALREADY')throw Error()
                startingUntil=Date.now()+10000
                // Keep the operation locked until the verified registration ACK is visible.
                for(let i=0;i<30;i++){
                    await refresh()
                    if(n!==operation)return false
                    if(current.connected)return true
                    if(!current.pending)return false
                    await pause()
                }
                return false
            }catch(_){if(n===operation)emit({pending:false,status:'连接未确认，请重试'});return false}
            finally{if(n===operation)busy=false}
        },
        async renew(){
            if(busy||startTask||renewTask||current.pending||!current.connected)return false
            const n=++operation
            busy=true;renewing=true;emit({pending:true,status:'正在续期'})
            try{
                const task=renewTask=invoke('renew')
                const clear=()=>{if(renewTask===task)renewTask=null}
                task.then(clear,clear)
                const r=await untilSettled(task)
                if(n!==operation||r!=='OK')return false
                for(let i=0;i<24;i++){
                    const ack=await untilSettled(invoke('renew-status'))
                    if(n!==operation)return false
                    if(ack==='CONFIRMED'){renewing=false;await refresh();return n===operation}
                    if(ack==='ENDED')return false
                    await pause()
                }
                return false
            }catch(_){return false}
            finally{if(n===operation){busy=false;renewing=false;emit({pending:false});await refresh()}}
        },
        async cancel(){
            if(cancelActive)return false
            // Supersede registration/renewal, then wait for their enqueue call so a
            // late STARTED/renew cannot resurrect a session after cancellation.
            ++operation;epoch++;busy=true;cancelActive=true;cancelling=true;renewing=false;startingUntil=0
            emit({connected:false,code:'',status:'正在断开',remaining:0,pairing:'',pending:true})
            try{
                const task=startTask||renewTask
                if(task)await untilSettled(task.catch(()=>{}))
                let accepted=false
                const until=Date.now()+20000
                for(let i=0;i<40&&Date.now()<until;i++){
                    if(!accepted){
                        const r=await untilSettled(invoke('cancel'))
                        if(r==='ENDED'){epoch++;ended();return true}
                        if(r==='OK')accepted=true
                        else if(r!=='PENDING')throw Error()
                    }
                    if(await untilSettled(invoke('status'))==='ENDED'){epoch++;ended();return true}
                    await pause()
                }
            }catch(_){}
            finally{busy=false;cancelActive=false}
            // Enqueue ACK, malformed replies and timeout are never end confirmations.
            emit({pending:true,status:'断开未确认，请重试'})
            return false
        },
        async refresh(){return refresh()}
    }
}

// ES-module export for direct use and Node contract tests. The assembler may remove this line.
export { createAssist }

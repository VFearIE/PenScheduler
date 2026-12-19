// Standalone controller: import from page assembly before export default.
// No lifecycle auto-start, no shell/technical content in device UI.
// The main page supplies the five-tap entry and dedicated screen markup.
function createAssist(options) {
    const o=options||{}, exec=o.exec, changed=typeof o.changed==='function'?o.changed:()=>{}
    const binary=String(o.binary||''), directory=String(o.directory||''), origin=String(o.origin||'')
    const ca=String(o.ca||'')
    if(typeof exec!=='function' || !/^\/[A-Za-z0-9_./-]+$/.test(binary) || !/^\/[A-Za-z0-9_./-]+$/.test(directory) || !/^https:\/\/[A-Za-z0-9.:-]+$/.test(origin) || (ca&&!/^\/[A-Za-z0-9_./-]+$/.test(ca)))throw Error('assist configuration')
    const quote=s=>"'"+String(s).replace(/'/g,"'\\''")+"'"
    let shown=false, timer=null, busy=false, epoch=0, startingUntil=0, cancelling=false, renewing=false
    let current={connected:false,code:'',status:'未连接',remaining:0,pairing:'',pending:false}
    const emit=next=>{current={...current,...next};changed({...current});return {...current}}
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
            const raw=await invoke('status')
            if(n!==epoch)return current
            const state=parse(raw)
            if(cancelling&&raw!=='ENDED')emit({connected:false,code:'',remaining:0,pairing:'',pending:true,status:'正在断开'})
            else if(state){startingUntil=0;emit({...state,pending:renewing,status:renewing?'正在续期':state.status})}
            else if(raw==='CONNECTING'||(raw==='ENDED'&&Date.now()<startingUntil))emit({pending:true,status:'正在连接'})
            else{startingUntil=0;cancelling=false;emit({connected:false,code:'',remaining:0,pairing:'',pending:false,status:'未连接'})}
        }catch(_){if(n===epoch)emit({status:current.connected?'正在重连':'未连接'})}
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
            if(busy||current.connected||current.pending)return false
            busy=true;emit({pending:true,status:'正在连接'})
            try{
                const r=await invoke('start')
                if(r!=='STARTED'&&r!=='ALREADY')throw Error()
                startingUntil=Date.now()+10000;
                // Keep the operation locked until the verified registration ACK is visible.
                for(let i=0;i<30;i++){
                    await refresh()
                    if(current.connected)return true
                    if(!current.pending)return false
                    await new Promise(resolve=>setTimeout(resolve,500))
                }
                return false
            }catch(_){emit({pending:false,status:'未连接'});return false}
            finally{busy=false}
        },
        async renew(){
            if(busy||current.pending||!current.connected)return false
            busy=true;renewing=true;emit({pending:true,status:'正在续期'})
            try{
                if(await invoke('renew')!=='OK')return false
                for(let i=0;i<24;i++){
                    const ack=await invoke('renew-status')
                    if(ack==='CONFIRMED'){renewing=false;await refresh();return true}
                    if(ack==='ENDED')return false
                    await new Promise(resolve=>setTimeout(resolve,500))
                }
                return false
            }finally{busy=false;renewing=false;emit({pending:false});await refresh()}
        },
        async cancel(){
            if(busy)return false
            busy=true
            try{
                const r=await invoke('cancel')
                if(r==='OK'||r==='ENDED'){
                    cancelling=r==='OK';startingUntil=0
                    emit({connected:false,code:'',status:cancelling?'正在断开':'未连接',remaining:0,pairing:'',pending:cancelling});return true
                }
                return false
            }finally{busy=false}
        },
        async refresh(){return refresh()}
    }
}

// ES-module export for direct use and Node contract tests. The assembler may remove this line.
export { createAssist }

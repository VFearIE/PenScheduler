// Concatenate before page.js. No imports, native module loads or bridge calls at file load.
// Persist only fixed event names + typed allowlisted fields; never pass raw errors/commands.
const JOURNAL_LIMITS = { events:128, bytes:49152, delay:300, interval:2000 }
const JOURNAL_FIELDS = {
    'app.start':['version','boot','uptime_s'], 'app.boot':['boot','uptime_s'],
    'app.ready':['fps','target','persistent','hook','model'],
    'app.show':['fps','target','persistent'], 'app.hide':['fps','target','pending'],
    'app.unload':['fps','target'], 'app.failure':['stage','reason'],
    'setting.change':['setting','before','after','ok'],
    'silent.attempt':['enabled'],
    'silent.result':['enabled','ok','stage','route','reason'],
    'silent.observation':['enabled','ok','route','reason'],
    'fps.apply':['fps','target','model','ok','stage'],
    'startup.inspect':['hook','enabled','worker','stage','ok'],
    'startup.change':['enabled','model','fps','stage','ok','reason'],
    'worker.receipt':['worker','fps','pid','start_ticks','ok','stage'],
    'restore.begin':['fps','model','stage'],
    'restore.result':['fps','model','ok','stage','reason'],
    'upload.begin':['stage'], 'upload.cancel':['stage'],
    'upload.result':['ok','status','stage','reason','duration_ms']
}
const JOURNAL_ENUMS = {
    setting:['target_fps','model_mode','layout_mode','extreme_mode','silent_mode','sleep_mode','persistent','touch_gain','touch_gain_factor'],
    model:['A','B','C','D','auto','unknown'],
    stage:['init','settings','apply','persist','hook','install','launch','receipt','recover','restore','collect','probe','save','send','fallback','response','cleanup','lifecycle','run'],
    reason:['timeout','cancelled','interrupted','unavailable','rejected','invalid','io','network','http','exception','unknown'],
    worker:['hold','smooth','unknown'],
    route:['ready','blocked','interrupted','unavailable'],
    silent_reason:['none','unsupported','busy','route','command','permission','stopped','timeout','unavailable','save_failed','prepare_failed']
}
function journalField(key,value){
    if(['ok','hook','persistent','enabled','pending'].includes(key))return typeof value==='boolean'?value:undefined
    if(key==='boot')return typeof value==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)?value:undefined
    if(key==='version')return typeof value==='string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)?value:undefined
    if(JOURNAL_ENUMS[key])return JOURNAL_ENUMS[key].includes(value)?value:undefined
    if(['before','after'].includes(key))return typeof value==='boolean' || (Number.isInteger(value)&&[0,10,20,30,45,48,60].includes(value)) || ['auto','A','B','C','D','landscape','portrait','unknown'].includes(value)?value:undefined
    const maxima={fps:240,target:240,uptime_s:315360000,duration_ms:86400000,status:599,pid:4194304,start_ticks:Number.MAX_SAFE_INTEGER}
    return Object.prototype.hasOwnProperty.call(maxima,key) && Number.isSafeInteger(value) && value>=0 && value<=maxima[key]?value:undefined
}
function journalClean(name,fields){
    if(!Object.prototype.hasOwnProperty.call(JOURNAL_FIELDS,name))return null
    const data={}
    for(const key of JOURNAL_FIELDS[name]){
        if(name==='setting.change'&&fields&&fields.setting==='touch_gain_factor'&&['before','after'].includes(key)){
            const n=fields[key],t=Math.round(Number(n)*10)
            if(typeof n==='number'&&Number.isFinite(n)&&t>=1&&t<=100&&Math.abs(n*10-t)<1e-7)data[key]=n
            continue
        }
        const value=name.startsWith('silent.')&&key==='reason'?(JOURNAL_ENUMS.silent_reason.includes(fields&&fields[key])?fields[key]:undefined):journalField(key,fields && fields[key])
        if(value!==undefined)data[key]=value
    }
    return data
}
function journalPath(dir){return typeof dir==='string' && /^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir)}
function journalQuote(text){return "'"+String(text).replace(/'/g,"'\\''")+"'"}
async function journalBound(read,command){
    let timer
    try{return await Promise.race([Promise.resolve().then(()=>read(command)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('journal_timeout')),1200)})])}
    finally{clearTimeout(timer)}
}
function createJournal(read,dir,options={}){
    const now=options.now||(()=>Date.now())
    const session=Math.max(0,Math.floor(now())).toString(36)+'-'+Math.random().toString(36).slice(2,10)
    const state={schema:1,generation:0,events:[],dropped:0}
    let sequence=0,dirty=false,timer=null,writing=null,lastWrite=-Infinity,loaded=false,loadPromise,closed=false
    let storage=journalPath(dir)?'pending':'unavailable',failures=0
    function trim(){
        while(state.events.length>JOURNAL_LIMITS.events || JSON.stringify(state).length>JOURNAL_LIMITS.bytes){state.events.shift();state.dropped++}
    }
    function decode(raw){
        if(typeof raw!=='string'||raw.length>JOURNAL_LIMITS.bytes)return null
        try{
            const parsed=JSON.parse(raw)
            if(parsed.schema!==1 || !Number.isSafeInteger(parsed.generation) || parsed.generation<0 || !Array.isArray(parsed.events))return null
            const events=[]
            for(const e of parsed.events.slice(-JOURNAL_LIMITS.events)){
                const data=e && journalClean(e.name,e.data)
                if(!data || !Number.isSafeInteger(e.at_ms) || e.at_ms<0 || !Number.isSafeInteger(e.seq) || e.seq<1 || typeof e.session!=='string' || !/^[a-z0-9-]{1,40}$/.test(e.session))continue
                const event={at_ms:e.at_ms,session:e.session,seq:e.seq,name:e.name,data}
                if(Number.isInteger(e.repeat)&&e.repeat>1)event.repeat=Math.min(e.repeat,9999)
                events.push(event)
            }
            return {schema:1,generation:parsed.generation,events,dropped:Number.isSafeInteger(parsed.dropped)&&parsed.dropped>=0?parsed.dropped:0}
        }catch(_){return null}
    }
    function init(){
        if(loadPromise)return loadPromise
        loadPromise=(async()=>{
            if(!journalPath(dir)){loaded=true;return false}
            const candidates=[]
            for(const slot of [0,1]){
                try{
                    const path=dir+'/events.'+slot+'.json'
                    const raw=await journalBound(read,'[ -f '+path+' ] && [ ! -L '+path+' ] && head -c '+(JOURNAL_LIMITS.bytes+1)+' '+path+' 2>/dev/null')
                    const value=decode(raw);if(value)candidates.push(value)
                }catch(_){storage='read_failed'}
            }
            candidates.sort((a,b)=>b.generation-a.generation)
            if(candidates[0]){
                state.generation=candidates[0].generation;state.dropped=candidates[0].dropped
                state.events=candidates[0].events.concat(state.events);trim()
            }
            loaded=true;if(storage==='pending')storage='ready'
            return true
        })()
        return loadPromise
    }
    function schedule(){
        if(closed || timer!==null || writing || !journalPath(dir))return
        timer=setTimeout(()=>{timer=null;flush().catch(()=>{})},Math.max(JOURNAL_LIMITS.delay,JOURNAL_LIMITS.interval-(now()-lastWrite)))
    }
    function event(name,fields={}){
        if(closed)return false
        const data=journalClean(name,fields);if(!data)return false
        const at=Math.max(0,Math.floor(now())),previous=state.events[state.events.length-1]
        if(previous && previous.session===session && previous.name===name && JSON.stringify(previous.data)===JSON.stringify(data) && at-previous.at_ms>=0 && at-previous.at_ms<2000){previous.repeat=Math.min(9999,(previous.repeat||1)+1)}
        else state.events.push({at_ms:at,session,seq:++sequence,name,data})
        dirty=true;trim();schedule();return true
    }
    function flush(){
        if(timer!==null){clearTimeout(timer);timer=null}
        if(writing)return writing.then(()=>dirty?flush():storage==='ready')
        if(!journalPath(dir))return Promise.resolve(false)
        writing=(async()=>{
            await init()
            if(!dirty)return true
            dirty=false;lastWrite=now()
            const generation=state.generation+1
            const body=JSON.stringify({...state,generation}),path=dir+'/events.'+(generation%2)+'.json'
            const cmd='umask 077; [ -d '+dir+' ] && [ ! -L '+path+' ] && [ ! -d '+path+' ] || exit 1; t='+path+'.new; [ ! -L "$t" ] && [ ! -d "$t" ] && rm -f "$t" || exit 1; trap \'rm -f "$t"\' EXIT; (set -C; printf %s '+journalQuote(body)+' > "$t") && chmod 600 "$t" && mv -f "$t" '+path+' && echo JOURNAL_OK'
            try{
                if(await journalBound(read,cmd)==='JOURNAL_OK'){state.generation=generation;storage='ready';return true}
            }catch(_){}
            failures++;storage='write_failed';dirty=true;return false
        })().finally(()=>{writing=null})
        return writing.then(ok=>{if(ok && dirty)schedule();return ok})
    }
    function snapshot(){
        // Rebuild on read as well, so callers cannot inject private values by mutating a result.
        const clean=decode(JSON.stringify(state))||{schema:1,generation:0,events:[],dropped:0}
        const contexts=clean.events.filter(e=>e.name==='app.boot' && e.data.boot)
        const current=contexts[contexts.length-1]
        const previous=current && contexts.slice(0,-1).reverse().find(e=>e.data.boot!==current.data.boot)
        return {...clean,storage,write_failures:failures,loaded,session,
            boot_context:{current:current?current.data:null,previous:previous?previous.data:null}}
    }
    async function start(version){
        event('app.start',{version})
        await init()
        if(journalPath(dir))try{
            const text=await journalBound(read,'head -c 40 /proc/sys/kernel/random/boot_id 2>/dev/null; echo; head -c 64 /proc/uptime 2>/dev/null')
            const lines=String(text||'').trim().split('\n'),boot=lines[0]
            const uptime=lines.slice(1).find(line=>/^\d{1,10}(?:\.\d{1,2})? \d{1,12}(?:\.\d{1,2})?$/.test(line))
            event('app.boot',{boot,uptime_s:uptime?Math.floor(Number(uptime.split(' ')[0])):undefined})
        }catch(_){}
        return flush()
    }
    async function close(){
        if(closed)return storage==='ready'
        closed=true
        if(timer!==null){clearTimeout(timer);timer=null}
        return flush()
    }
    return {init,start,event,flush,snapshot,close,transition:(setting,before,after,ok)=>event('setting.change',{setting,before,after,ok})}
}
function journalFor(page){
    if(!page._journal)page._journal=createJournal(sh,page.dir)
    return page._journal
}

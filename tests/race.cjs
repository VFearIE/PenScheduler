const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const src=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(k=>fs.readFileSync('view/'+k+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.page=')
const tick=()=>new Promise(r=>setImmediate(r))
async function fixture(){
 const trace=[], writes=[],env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',setTimeout,clearTimeout,setInterval,clearInterval,console,clock:3000,Date:class extends Date{static now(){return env.clock}}}
 vm.runInNewContext(src+'\nthis.initialize=initNativeSafety;this.safety=nativeSafety;setLevel=n=>new Promise(resolve=>trace.push({n,resolve}));save=(d,k,v)=>new Promise(resolve=>writes.push({v,resolve}))',Object.assign(env,{trace,writes}))
 await env.initialize('RK3562_Y02_V0');assert.equal(env.safety().blocked,false)
 const p=Object.assign(env.page.data(),env.page.methods,{_jobs:{},fps:60,savedFps:60,appliedFps:60,ready:true,startupScreen:false,autoClass:'A'})
 const display=()=>p.selectedFps||p.fps
 function fire(){clearTimeout(p._jobs.pick);return p.commitPick(p.pickRevision)}
 return {p,trace,writes,env,display,fire}
}
async function race(mode){
 const {p,trace,writes,env,display,fire}=await fixture()
 try{
 p.pickFps(20);assert.equal(display(),20);env.clock+=239;await fire();assert.equal(trace.length,0);env.clock++;const first=fire();assert.equal(trace[0].n,20);assert.equal(display(),20)
 if(mode.startsWith('write')){trace[0].resolve(true);await tick();assert.equal(writes[0].v,'20')}
 if(mode==='reopen'){p.onHide();p.onShow()}
 const stale=p.pickRevision
 for(const f of [40,10,30,50]){p.pickFps(f);assert.equal(display(),f)}
 await p.commitPick(stale);assert.equal(display(),50)
 if(mode.startsWith('write'))writes[0].resolve(mode==='write-ok');else trace[0].resolve(mode!=='reject')
 await first;assert.equal(display(),50);assert.equal(p.modal,'');assert.equal(writes.length,mode.startsWith('write')?1:0)
 env.clock+=1199;await fire();assert.equal(trace.length,1);env.clock++;const last=fire();assert.equal(display(),50);assert.deepEqual(trace.map(x=>x.n),[20,50]);trace[1].resolve(true);await tick();assert.equal(writes.at(-1).v,'50');writes.at(-1).resolve(true);await last
 assert.equal(display(),50);assert.equal(p.savedFps,50);assert.equal(p.selectedFps,0)
 console.log('PASS no stale selection or stale dialog:',mode)
 }finally{p.onUnload()}
}
async function results(){
 const {p,env,display,fire,trace}=await fixture();let sends=0,collects=0
 try{
 p.pickFps(10);env.clock+=240;const last=fire();trace[0].resolve(false);await last;assert.equal(display(),60);assert.equal(p.modal,'info');p.dismiss()
 p.dir='fixture';env.collectInfo=async()=>{collects++;return {app:{},fps:{}}};p.send=async()=>{sends++}
 for(const [sample,state] of [[{ok:true,effective:true},'yes'],[{ok:false},'unknown'],[{ok:true,effective:false},'no'],[{ok:true,effective:false,referenceOnly:true},'no']]){
  p.measure=async()=>({...sample,ratio:1,ticks10:40,ticks60:40});await p.doCheckFpsCapability();assert.equal(p.checkState,state)
  if(state!=='no'){p.uploadFromResult();assert.equal(p.modal,'result');p.dismiss();continue}
  assert.equal(p.title,'帧率调节不可用');const prev=collects;const promise=p.uploadFromResult();p.uploadFromResult();await tick();assert.equal(collects,prev+1);assert.equal(p.modal,'note');p.finishNote(false);await promise;assert.equal(sends,0);assert.equal(p.busy,'')
 }
 console.log('PASS final rejection rollback, green/red/unknown, single upload entry and cancel')
 }finally{p.onUnload()}
}
;(async()=>{for(const x of ['success','reject','write-ok','write-fail','reopen'])await race(x);await results()})().catch(e=>{console.error(e);process.exitCode=1})

const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source=fs.readFileSync('view/speaker.js','utf8');
function harness(){
 let now=1000,reply='blocked integrated',hold=false,startOk=true,startThrows=false;
 const timers=[],calls=[],rows=[];
 const module={start(dir,action){calls.push({dir,action});if(startThrows)throw Error('native failure');return startOk},pollResult(){return hold?null:reply}};
 const e={Date:{now:()=>now},Map,require(name){assert.equal(name,'speaker_control');return module},setTimeout(resolve){timers.push(resolve)}};
 vm.runInNewContext(source+`\nthis.refresh=refreshSilentStatus;this.run=dir=>speakerRun(dir,'status');this.pending=v=>{_speakerPending=v};speakerPrepare=prepareSpeakerFiles=()=>{throw Error('read-only helper prepared files')};`,e);
 const page={dir:'/userdata/miniapp/data/mini_app/pkg/8001910000000099/data',ready:true,visible:true,dead:false,busy:false,pendingFps:0,resetBlocked:false,recoveryMode:false,recoveryReadOnly:false,startupScreen:false,modal:'',session:4,_pollGeneration:0,silent:false,silentAvailable:false,silentState:'读取中',silentRequested:null,silentCheckedAt:0,silentRuntimeConfirmed:false,recordSilentEvidence(name,data){rows.push({name,data})}};
 return {page,calls,rows,refresh:()=>e.refresh(page),run:()=>e.run(page.dir),advance:n=>{now+=n},setReply:v=>{reply=v},hold:v=>{hold=v},startOk:v=>{startOk=v},startThrows:v=>{startThrows=v},pending:e.pending,async settle(p){hold=false;assert.equal(timers.length,1);timers.shift()();await p},async timeout(p){now+=6000;assert.equal(timers.length,1);timers.shift()();await p}};
}
const state=p=>JSON.stringify([p.silent,p.silentAvailable,p.silentState,p.silentRequested,p.silentRuntimeConfirmed,p.silentCheckedAt,p._silentEvidenceObservation]);
(async()=>{
 const h=harness(),p=h.page;
 await h.refresh();assert(p.silent&&p.silentAvailable&&p.silentRuntimeConfirmed);assert.equal(p.silentState,'已启用');assert.equal(h.rows.length,1);
 await h.refresh();h.advance(9999);await h.refresh();assert.equal(h.calls.length,1);
 h.advance(1);await h.refresh();assert.equal(h.calls.length,2);assert.equal(h.rows.length,1,'unchanged observation must not log');
 h.advance(10000);h.setReply('interrupted integrated');await h.refresh();assert(!p.silent&&!p.silentRuntimeConfirmed);assert(p.silentAvailable);assert.equal(p.silentState,'保护待恢复');assert.equal(h.rows.length,2);
 h.advance(10000);h.setReply('ready integrated');await h.refresh();assert(!p.silent&&!p.silentRuntimeConfirmed);assert(p.silentAvailable);assert.equal(p.silentState,'已关闭');
 assert.equal(p.silentCheckedAt,31000);
 h.advance(10000);p.silentRequested=true;await h.refresh();assert.equal(p.silentState,'未生效');assert(!p.silent&&!p.silentRuntimeConfirmed);assert.equal(p.silentRequested,true);assert.equal(p.silentCheckedAt,41000);assert.equal(h.rows.length,3,'intent-only display change does not duplicate route observation');
 for(const requested of [false,null]){h.advance(10000);p.silentRequested=requested;await h.refresh();assert.equal(p.silentState,'已关闭');assert.equal(p.silentRequested,requested)}
 for(const raw of ['error route','error permission','error unsupported','error busy','nonsense']){
  h.advance(10000);p.silent=true;p.silentRuntimeConfirmed=true;h.setReply(raw);await h.refresh();assert(!p.silent&&!p.silentAvailable&&!p.silentRuntimeConfirmed);assert.equal(p.silentState,'状态未确认');assert.equal(h.rows.at(-1).data.route,'unavailable');
 }
 assert(h.calls.every(c=>c.action==='status'));assert(h.rows.every(r=>r.name==='silent.observation'));
 for(const [key,value] of Object.entries({ready:false,dir:'',visible:false,dead:true,busy:'silent',pendingFps:60,resetBlocked:true,recoveryMode:true,recoveryReadOnly:true,startupScreen:true,modal:'info'})){
  const t=harness();t.page[key]=value;const before=state(t.page);await t.refresh();assert.equal(t.calls.length,0,key);assert.equal(state(t.page),before,key);assert.equal(t.page._silentNextRead,undefined,key);
 }
 {const t=harness();t.pending(true);await t.refresh();assert.equal(t.calls.length,0);assert.equal(t.page._silentNextRead,undefined)}
 {const t=harness();t.hold(true);const first=t.refresh();assert.equal(t.page._silentPolling,true);await t.refresh();assert.equal(t.calls.length,1);await t.settle(first);assert.equal(t.page._silentPolling,false)}
 const invalidations={hide:p=>{p.visible=false},busy:p=>{p.busy='silent'},dead:p=>{p.dead=true},fps:p=>{p.pendingFps=60},epoch:p=>{p.session++},generation:p=>{p._pollGeneration++},read:p=>{p._silentRead++},version:p=>{p._silentVersion=1},toggle:p=>{p.silent=true},directory:p=>{p.dir+='-changed'},recovery:p=>{p.recoveryMode=true},readOnly:p=>{p.recoveryReadOnly=true},reset:p=>{p.resetBlocked=true},startup:p=>{p.startupScreen=true},modal:p=>{p.modal='info'}};
 for(const [name,invalidate] of Object.entries(invalidations)){
  const t=harness();t.hold(true);const pending=t.refresh();invalidate(t.page);const before=state(t.page);await t.settle(pending);assert.equal(state(t.page),before,name);assert.equal(t.rows.length,0,name);assert.equal(t.page._silentPolling,false,name);
 }
 {const t=harness();t.hold(true);const pending=t.refresh();t.page.visible=false;t.page._pollGeneration++;t.page.visible=true;await t.settle(pending);assert.equal(t.rows.length,0,'hide/show with generation invalidation')}
 {const t=harness();t.hold(true);const pending=t.refresh();t.page.busy='silent';t.page._silentVersion=1;t.page.busy=false;await t.settle(pending);assert.equal(t.rows.length,0,'finished newer toggle invalidates read')}
 {const t=harness();t.hold(true);const pending=t.refresh();const competing=await t.run();assert.equal(competing.ok,false);assert.equal(competing.error,'busy');assert.equal(t.calls.length,1);await t.settle(pending);assert.equal(t.rows.length,1,'competing call must not consume result')}
 {const t=harness();const pending=t.refresh();t.hold(true);const competing=t.run();await pending;assert.equal(t.rows.length,0,'another command owns pending slot before observation commit');await t.settle(competing);assert.equal(t.calls.length,2)}
 for(const kind of ['reject','throw','timeout']){
  const t=harness();t.page.silent=true;t.page.silentRuntimeConfirmed=true;
  if(kind==='reject')t.startOk(false);if(kind==='throw')t.startThrows(true);if(kind==='timeout')t.hold(true);
  const pending=t.refresh();if(kind==='timeout')await t.timeout(pending);else await pending;
  assert(!t.page.silent&&!t.page.silentAvailable&&!t.page.silentRuntimeConfirmed,kind);assert.equal(t.page.silentState,'状态未确认');assert.equal(t.page._silentPolling,false);assert.equal(t.rows[0].data.reason,kind==='reject'?'busy':kind==='throw'?'command':'timeout');
 }
 console.log('PASS production refreshSilentStatus + speakerRun in VM: 10s throttle, one inflight, blocked/interrupted/ready/errors, state-change evidence, all safety gates, epoch/read/version/toggle freshness, timeout; no real timers/device/audio/files/network');
})().catch(e=>{console.error(e);process.exitCode=1});

const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source=fs.readFileSync('view/reset.js','utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
const stages=['touchGain','helpers','gpu','hooks','mount','assist','awake','audio','fps','powerKey','penTip','cleanup'];
function fixture(failure='',extra={}){
 const calls=[],files={silent_mode:'1',target_fps:'60'},p={dir:'test',fps:60};
 const e={console,Map,Set,quote:s=>"'"+s+"'",calls,failure,files,load:async(d,k)=>files[k]||'',save:async(d,k,v)=>{calls.push('marker');if(failure==='marker')return false;files[k]=v;return true},sh:async c=>{if(c.includes('TOUCH_NOT_LOADED'))return '';calls.push('finalize');return failure==='finalize'?'':'DONE'},modelClass:()=> 'C',nativeSafety:()=>({ready:true,blocked:false}),...extra};
 vm.runInNewContext(source+`\nthis._awakeResetting=new Set();this._awakePreparing=new Map();this._speakerPreparing=new Map();this._penTipPreparing=new Map();
 disableTouchGain=()=>{calls.push('touchGain');return failure!=='touchGain'};
 resetStopHelpers=async()=>{calls.push('helpers');return {ok:failure!=='helpers',reason:'helper busy'}};
 resetGpuReceipt=async()=>{calls.push('gpu');return failure!=='gpu'};
 resetHooks=async()=>{calls.push('hooks');return failure!=='hooks'};
 clearCfgMount=async()=>{calls.push('mount');return failure!=='mount'};
 resetAssist=async()=>{calls.push('assist');return failure!=='assist'};
 resetAwake=async()=>{calls.push('awake');return failure!=='awake'};
 resetAudio=async()=>{calls.push('audio');return failure!=='audio'};
 setLevel=async()=>{calls.push('fps');return failure!=='fps'};
 resetPowerKey=async()=>{calls.push('powerKey');return failure!=='powerKey'};
 resetPenTip=async()=>{calls.push('penTip');return failure!=='penTip'};
 resetCleanup=async()=>{calls.push('cleanup');return failure!=='cleanup'};
 this.perform=completeReset;this.recover=recoverPendingReset;`,e);
 return {e,p,calls,files};
}
(async()=>{
 for(const failure of ['marker',...stages,'finalize']){
  const {e,p,calls,files}=fixture(failure),r=await e.perform(p);
  assert.equal(r.ok,false,failure);assert.equal(p.resetBlocked,true);assert.equal(p.resetReport,r);assert(r.failed.some(x=>x.key===failure));assert.equal(files['reset.pending'],failure==='marker'?undefined:'1');
  assert(Array.isArray(r.done)&&r.done.every(x=>typeof x==='string'));assert(r.failed.every(x=>x.key&&x.step&&x.reason));assert(r.skipped.every(x=>x.key&&x.step&&x.reason));
  if(failure==='marker'){assert.deepEqual(calls,['marker']);continue}
  if(!['cleanup','finalize'].includes(failure)){assert(!calls.includes('cleanup'));assert(!calls.includes('finalize'))}
  if(failure==='helpers'){for(const k of ['gpu','mount','fps']){assert(!calls.includes(k));assert(r.skipped.some(x=>x.key===k))}for(const k of ['hooks','assist','awake','audio','powerKey','penTip'])assert(calls.includes(k))}
  if(failure==='gpu'){for(const k of ['hooks','mount','assist','awake','audio','fps','powerKey','penTip'])assert(calls.includes(k));assert.deepEqual(plain(r.pendingFeatures),['gpu','resources','startup'])}
  if(failure==='hooks'||failure==='assist'||failure==='awake')assert(calls.includes('audio'));
  if(failure==='audio')assert(calls.includes('fps'));
 }
 let x=fixture(),r=await x.e.perform(x.p);assert(r.ok);assert.deepEqual(x.calls,['marker',...stages,'finalize']);assert.equal(x.p.resetBlocked,false);assert.deepEqual(plain(r.pendingFeatures),[]);
 console.log('PASS all independent failure paths, explicit dependency skips, structured reports, cleanup gate and successful reset');
 x=fixture();let finish;x.e._awakePreparing.set('test',new Promise(resolve=>finish=resolve));let timeout;
 x.e.setTimeout=fn=>{timeout=fn;return 1};x.e.clearTimeout=()=>{};
 const waiting=x.e.perform(x.p);await new Promise(setImmediate);timeout();r=await waiting;
 assert(r.pending);assert.deepEqual(x.calls,['marker']);assert(x.e._awakeResetting.has('test'));assert.equal(await x.e.perform(x.p),r);finish(true);await new Promise(setImmediate);assert(!x.e._awakeResetting.has('test'));assert.deepEqual(x.calls,['marker']);
 x.e._awakePreparing.clear();delete x.e.setTimeout;delete x.e.clearTimeout;assert((await x.e.perform(x.p)).ok);
 console.log('PASS bounded prepare wait keeps mutex, prevents retry races and never auto-continues after settlement');
 x=fixture();let release,lateWrites=0;timeout=null;x.e.setTimeout=fn=>{timeout=fn;return 1};x.e.clearTimeout=()=>{};x.e.waitNative=()=>new Promise(resolve=>release=resolve);x.e.write=()=>{lateWrites++;return true};
 vm.runInNewContext('resetAudio=async(d,s)=>{await s.call(waitNative);return s.call(write)}',x.e);
 const active=x.e.perform(x.p);await new Promise(setImmediate);timeout();r=await active;assert(r.pending);assert.equal(r.resumeFrom,'audio');assert(!x.calls.includes('cleanup'));assert(!x.calls.includes('fps'));assert(x.e._awakeResetting.has('test'));assert.equal(await x.e.perform(x.p),r);release(true);await new Promise(setImmediate);assert.equal(lateWrites,0);assert(!x.e._awakeResetting.has('test'));assert(!x.calls.includes('finalize'));
 console.log('PASS stage deadline reports pending, holds mutex until native settlement and rejects late continuation writes');
 x=fixture();x.e.sh=async()=> 'RESET_PENDING';assert.equal(await x.e.recover(x.p),false);assert.equal(await x.e.recover(x.p),false);assert.deepEqual(x.calls,[]);assert(x.p.resetBlocked);assert(x.p.resetReport.failed.some(x=>x.key==='marker'));x.e.sh=async()=> 'unreadable';assert.equal(await x.e.recover({dir:'test'}),false);assert.deepEqual(x.calls,[]);
 console.log('PASS pending/unknown startup marker remains read-only; zero helpers, sound, cancellation or cleanup');
})().catch(e=>{console.error(e);process.exitCode=1});

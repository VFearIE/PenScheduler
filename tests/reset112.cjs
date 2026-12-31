const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source=fs.readFileSync('view/reset.js','utf8');
function harness(fail=''){
 const calls=[],files={'silent_mode':'1','target_fps':'60'},p={dir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',fps:60,modelMode:'A',autoClass:'A'};
 const env={calls,files,quote:s=>"'"+s+"'",modelClass:()=> 'A',nativeSafety:()=>({blocked:false}),save:async(d,k,v)=>{calls.push('marker');files[k]=v;return fail!=='marker'},load:async(d,k)=>files[k]||'',sh:async c=>{calls.push('finalize');return fail==='finalize'?'':'DONE'},setLevel:async n=>{calls.push('fps');assert.equal(n,30);return fail!=='fps'}};
 vm.runInNewContext(source+"\nresetStopHelpers=async()=>{calls.push('helpers');return {ok:failure!=='helpers'}};resetGpuReceipt=async()=>{calls.push('gpu');return failure!=='gpu'};resetHooks=async()=>{calls.push('hooks');return failure!=='hooks'};clearCfgMount=async()=>{calls.push('mount');return failure!=='mount'};resetAssist=async()=>{calls.push('assist');return failure!=='assist'};resetAwake=async()=>{calls.push('awake');return failure!=='awake'};resetAudio=async()=>{calls.push('audio');return failure!=='audio'};resetPowerKey=resetPenTip=async()=>true;resetCleanup=async()=>{calls.push('cleanup');return failure!=='cleanup'};this.reset=completeReset;",Object.assign(env,{failure:fail}));
 return {env,p,calls,files};
}
(async()=>{
 for(const fail of ['marker','helpers','gpu','hooks','mount','assist','awake','audio','fps','cleanup','finalize']){
  const h=harness(fail),res=await h.env.reset(h.p);assert.equal(res.ok,false,fail);assert.equal(h.p.resetBlocked,true,fail+' must retain disable state');
  if(fail==='marker')assert.deepEqual(h.calls,['marker']);
  // 1.1.7: a failed hook must not prevent independent audio restoration.
  if(fail==='hooks')assert(h.calls.includes('audio'));
  if(fail==='audio')assert(!h.calls.includes('cleanup'));
 }
 const h=harness(),result=await h.env.reset(h.p);assert.equal(result.ok,true);assert.deepEqual(h.calls,['marker','helpers','gpu','hooks','mount','assist','awake','audio','fps','cleanup','finalize']);assert.equal(h.p.resetBlocked,false);assert.equal(h.p.savedFps,0);assert.equal(h.p.silent,false);assert.equal(h.p.persistent,false);assert.equal(h.p.extreme,false);
 console.log('PASS full reset order, eleven failures retain disable marker, independent cleanup continues, audio before cleanup, no success for partial reset');
})().catch(e=>{console.error(e);process.exitCode=1});

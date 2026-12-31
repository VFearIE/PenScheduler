const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const parts=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'];const source=parts.map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
(async()=>{
 for(const cls of ['B','C']){
  let fps=60,dbg=0,marker=true;const trace=[];const e={console,setTimeout,clearTimeout,setInterval,clearInterval,read:async c=>{if(c.includes('echo RESET_PENDING'))return marker?'RESET_PENDING':'RESET_CLEAR';if(c.includes('rm -f reset.pending')){marker=false;return 'DONE'}if(c.includes('setRenderConfig')){dbg++;return '{"ret":0}'}return ''},records:{model_mode:'auto',target_fps:'60'},route:cls};
  for(const n of ['aboutIcon','speakerMuted','speakerOpen','sleepSunOn','sleepSunOff','enhancementChevron','penTipOn','penTipOff','statusSpeakerOff','statusSpeakerOn','statusSleepOff','statusSleepOn','statusTipOff','statusTipOn'])e[n+'Img']='';
  vm.runInNewContext(source+`\nsh=async c=>read(c);load=async(d,k)=>records[k]||'';save=async()=>true;logKB=async()=>0;_nativeSafety={ready:true,allowed:true,blocked:false,cls:route};probeNativeFps=()=>({ok:true,fps:readFps()});setNativeFps=f=>{setFps(f);return true};resetStopHelpers=async()=>({ok:true});resetGpuReceipt=resetHooks=clearCfgMount=resetAssist=resetAwake=resetAudio=resetPowerKey=resetPenTip=resetCleanup=async()=>true;this.perform=completeReset;`,Object.assign(e,{readFps:()=>fps,setFps:f=>{trace.push(f);fps=f}}));
  const p=Object.assign(e.root.data(),e.root.methods,{dir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',readSilent:async()=>{},readEnhancementSleep:async()=>{},readPenTip:async()=>{},readStartup:async()=>{},show(){}});
  await p.readSettings({board:cls==='C'?'Almond_V0':'RK3562_Melon_V0',dt:''});assert.equal(dbg,0);assert.equal(fps,60);assert.equal(marker,true);assert.deepEqual(trace,[]);assert.equal(p.resetBlocked,true);
  // 1.1.7: preserve route/readback coverage after an explicit confirmed reset.
  assert.equal((await e.perform(p)).ok,true);assert.equal(dbg,0);assert.equal(fps,30);assert.equal(marker,false);assert.deepEqual(trace,[30]);assert.equal(p.resetBlocked,false);
  console.log('PASS pending first mount '+cls+': read-only marker; explicit reset uses native30 readback, zero DBG and final marker verification');
 }
})().catch(e=>{console.error(e);process.exitCode=1});

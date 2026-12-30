import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
const read=p=>fs.readFileSync(p,'utf8')
const code=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>read('view/'+n+'.js')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.page=').replace('__VERSION__','1.0.9')
const lib=await import('data:text/javascript;base64,'+Buffer.from(read('src/lib/report.js')).toString('base64'))
const hang=()=>new Promise(()=>{})
async function test(which){
 const levels=[];let saved,diag
 const shell=async cmd=>{
   if(cmd.includes('--unix-socket')){
     const f=+cmd.match(/"value":"(\d+)"/)[1]; levels.push(f)
     if(which==='delayed switch'&&f===10)await new Promise(r=>setTimeout(r,17400))
     if(which==='restore stuck'&&f===50)return hang()
     return {output:'{"ret":0}'}
   }
   if(cmd.includes('=DT=')&&which==='slow query')return hang()
   if(cmd.includes('/dri/0/state'))return {output:'mode: "280x936": 60 30000'}
   if(cmd.startsWith('get_pcba_version'))return {output:'FUTURE_A9_V2\nOK=1'}
   if(cmd.startsWith('pidof '))return {output:'84'}
   if(cmd.includes('/84/stat'))return {output:''}
   return {output:''}
 }
 const env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',...lib,console,setTimeout,clearTimeout,setInterval,clearInterval,aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',require:()=>({Shell:{execAsync:shell}}),collectInfo:async(sh,live,deadline,...rest)=>{const data=await lib.collectInfo(sh,live,Math.min(deadline,Date.now()+12000),...rest);diag=data;return data}}
 vm.runInNewContext(code+'\nthis.initialize=initNativeSafety;this.safety=nativeSafety',env)
 await env.initialize('RK3562_Y02_V0')
 assert.equal(env.safety().blocked,false)
 const p=Object.assign(env.page.data(),env.page.methods,{_jobs:{},dir:'/userdata/miniapp/data/mini_app/pkg/8001910000000099/data',ready:true,startupScreen:false,fps:50,autoClass:'A'})
 const measure=p.measure;p.measure=function(restore,deadline){return measure.call(this,restore,Math.min(deadline,started+17000))}
 const started=Date.now(); const pending=p.doUploadLog()
 try{
  while(p.modal!=='note'&&Date.now()-started<20100)await new Promise(r=>setTimeout(r,5))
  const elapsed=Date.now()-started
  assert.equal(p.modal,'note');assert(elapsed<20000);assert(!p.driveOn);assert.equal(diag.fps.probe.ok,false);assert.deepEqual(levels,which==='delayed switch'?[10]:[10,50]);assert.equal(diag.hardware.board,'FUTURE_A9_V2');assert.equal(p.restoreError,which!=='slow query')
  if(which==='slow query'){assert(diag.diagnostics.budget_exceeded || diag.diagnostics.timeouts.includes('hardware'));assert(diag.diagnostics.duration_ms>0 && diag.diagnostics.duration_ms<20000)}
  if(which==='delayed switch'){
   assert.equal(diag.fps.probe.err,'deadline');assert.equal(diag.fps.restore_accepted,false)
   const lateDeadline=Date.now()+1500
   while(levels.length<2&&Date.now()<lateDeadline)await new Promise(r=>setTimeout(r,5))
   assert.deepEqual(levels,[10,50],'late switch must restore saved 50 exactly once without resuming the 60 FPS probe')
  }
  p.finishNote(false);await pending
  console.log('PASS',which,elapsed+'ms',diag.fps.probe.err,'restoreAccepted='+diag.fps.restore_accepted)
 }finally{p.onUnload()}
}
await Promise.all(['slow query','delayed switch','restore stuck'].map(test))

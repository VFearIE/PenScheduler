import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const read=p=>fs.readFileSync(p,'utf8')
const src=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>read(`view/${n}.js`)).join('\n')
 .replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.page=')
 .replace('/*HOLD_SOURCE*/null',JSON.stringify(read('view/hold.sh')))
 .replace('/*SMOOTH_SOURCE*/null',JSON.stringify(read('view/smooth.sh')))
 .replace('__VERSION__','1.1.0')
const dir='/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data'
function harness(records,{active=false,allowNative=false,failSave=''}={}){
 const commands=[],loads=[],mutations=[],writes=[],native={probe:0,set:[]},checks={count:0,collect:0}
 let fps=30
 const env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',console,setTimeout,clearTimeout,setInterval,clearInterval,aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',UPLOAD_SECRET:'test',utf8:String,toHex:String,hmacSha256:()=>'',
  collectInfo:async()=>{checks.collect++;return {app:{},engine:{},fps:{}}},
  probeFps:async(_sh,set)=>{
   checks.count++
   assert.equal(await set(10),false,'D availability check must not change FPS')
   assert.equal(await set(60),false,'D availability check must not change FPS')
   return {ok:true,effective:false,referenceOnly:true,accepted10:false,accepted60:false,ticks10:80,ticks60:82,ratio:1.025}
  },
  $dataDir:dir,require(name){
   loads.push(name)
   if(name==='fpsctl_rates117'){
    assert.equal(allowNative,true,'D automatic startup must never require fpsctl')
    return {probe(){native.probe++;return JSON.stringify({ok:true,fps})},setFps(f){native.set.push(f);fps=f;return JSON.stringify({ok:true,fps})}}
   }
   if(name==='global')throw Error('unavailable editor')
   assert.equal(name,'bridge')
   return {Shell:{execAsync:async cmd=>{
    const bounded=cmd.match(/^timeout -k 1 \d+ sh -c '([\s\S]*)'$/)
    if(bounded)cmd=bounded[1].split("'\\''").join("'")
    commands.push(cmd)
    if(cmd.includes('mount --bind') || cmd.includes('/setRenderConfig') || cmd.includes('scaling_min_freq') || cmd.includes('setsid /bin/sh') || cmd.includes('/bin/sh -c') || (cmd.includes('HOLD108') && cmd.includes('chmod 700')) || cmd.includes('smooth.sh.disabled') || cmd.includes('boot.sh.disabled'))mutations.push(cmd)
    if(cmd.endsWith('echo SAVED')){
     const m=/mv -f \S+ \/userdisk\/miniapp\/data\/mini_app\/pkg\/8001910000000099\/data\/(\w+) && echo SAVED$/.exec(cmd)
     assert.ok(m,'unexpected setting write: '+cmd)
     const value=/printf %s '([^']*)' > /.exec(cmd);assert.ok(value)
     if(m[1]===failSave)return {output:''}
     records[m[1]]=value[1];writes.push([m[1],value[1]]);return {output:'SAVED'}
    }
    if(cmd.endsWith('echo JOURNAL_OK'))return {output:'JOURNAL_OK'}
    if(cmd.includes('/api/announcement'))return {output:'{"updated_at":"fixture","text":"D class announcement fixture"}'}
    if(cmd.includes('get_pcba_version'))return {output:'Cherry-3566_V0'}
    if(cmd.includes('/proc/device-tree/model'))return {output:'Rockchip RK3566 Youdao CHERRY LP4 Board'}
    if(cmd.includes('cat /etc/miniapp/resources/cfg.json'))return {output:'{"screen":{"width":800,"height":254,"direction":270}}'}
    if(cmd.includes('head -1 /sys/class/drm'))return {output:'480x800'}
    const file=new RegExp('^cat '+dir+'/([^ ]+) 2>/dev/null(?: \\|\\| true)?$').exec(cmd)
    if(file)return {output:records[file[1]]||''}
    if(cmd.startsWith('hook=\n'))return {output:'/userdisk/skip_re/skip_login.sh\n'+(active?'1/1\non':'0/0\noff')}
    if(cmd.startsWith('for p in /userdisk/skip_re/'))return {output:'/userdisk/skip_re/skip_login.sh'}
    if(cmd.startsWith("p='/userdisk/skip_re/skip_login.sh'; b="))return {output:active?'1/1\non':'0/0\noff'}
    if(cmd.includes('echo END'))return {output:'END'}
    return {output:''}
   }}}
  }}
 vm.runInNewContext(src+'\nthis.api={nativeSafety,nativeFailureMessage,setLevel,modelClass}',env)
 const p=Object.assign(env.page.data(),env.page.methods)
 for(const [k,get] of Object.entries(env.page.computed))Object.defineProperty(p,k,{get})
 return {env,p,commands,loads,mutations,writes,native,checks,async mount(){await env.page.mounted.call(p);p.dismiss()},async close(){p.onUnload();if(p._journal)await p._journal.flush()}}
}
function untouched(h,label){
 assert.equal(h.loads.includes('fpsctl_rates117'),false,label+' native load')
 assert.equal(h.native.probe,0,label+' native probe');assert.deepEqual(h.native.set,[],label+' native set')
 assert.deepEqual(h.mutations,[],label+' render/hold/GPU mutation')
 assert.equal(h.commands.some(c=>c.includes('FALCON=')),false,label+' unnecessary native identity discovery')
}
async function unsupported(h){
 const {p,env}=h
 assert.equal(p.ready,true);assert.equal(p.autoClass,'D');assert.equal(env.api.modelClass(p),'D')
 assert.equal(p.temporarilyUnsupported,true);assert.equal(env.api.nativeSafety().blocked,true)
 assert.equal(p.extreme,false);assert.equal(p.gpuMax,0)
 for(const cls of ['A','B','C','D'])assert.equal(await env.api.setLevel(60,cls),false)
 untouched(h,'D startup')
 const before={fps:p.fps,saved:p.savedFps,applied:p.appliedFps,persistent:p.persistent,writes:h.writes.length}
 await p.pickFps(50);assert.equal(p.fps,before.fps);assert.equal(p.savedFps,before.saved);assert.equal(p.appliedFps,before.applied)
 p.dismiss();p.toggleExtreme();assert.equal(p.extreme,false);p.dismiss()
 // Enabling hold must be disabled; the inherited active hold must not be restarted.
 if(!p.persistent){await p.togglePersist();assert.equal(p.persistent,false);p.dismiss()}
 await p.updateExtreme(true);assert.equal(p.extreme,false);p.dismiss()
 assert.equal(h.writes.length,before.writes,'disabled controls must not save FPS/extreme settings')
 untouched(h,'D disabled controls')
 await p.doCheckFpsCapability();assert.equal(h.checks.count,1,'availability check remains callable')
 assert.equal(p.modal,'result');assert.equal(p.checkState,'no');assert.equal(p.fps,before.fps)
 untouched(h,'D availability check');p.dismiss()
 p.openMotion();assert.equal(p.modal,'motionMenu','animation tool remains available');p.dismiss()
 p.chooseLayout();assert.equal(p.modal,'layout','layout remains available');p.dismiss()
 p.chooseModel();assert.equal(p.modal,'model','model selector remains available');p.dismiss()
 p.askConfirm('reboot');assert.equal(p.modal,'confirm','reboot confirmation remains available');p.dismiss()
 p.askConfirm('poweroff');assert.equal(p.modal,'confirm','poweroff confirmation remains available');p.dismiss()
 p.askConfirm('reset');assert.equal(p.modal,'confirm','reset confirmation remains available');p.dismiss()
 await p.announcement(false);assert.equal(p.modal,'ann');assert.equal(p.annText,'D class announcement fixture');p.dismiss()
 const collected=h.checks.collect,measured=h.checks.count
 const upload=p.doUploadLog()
 for(let i=0;i<100 && p.modal!=='note';i++)await new Promise(resolve=>setImmediate(resolve))
 assert.equal(p.modal,'note','D diagnostics must reach user supplement/cancel step')
 assert.equal(h.checks.collect,collected+1);assert.equal(h.checks.count,measured+1)
 p.finishNote(false);await upload;assert.equal(p.busy,'');assert.equal(p.modal,'')
 assert.equal(h.commands.some(c=>c.includes('/api/upload')),false,'cancelled diagnostics must not upload')
 for(let i=0;i<5;i++)p.tapVersion()
 assert.equal(p.modal,'assist','developer assist remains available')
 assert.ok(p._assist);p.closeAssist()
 untouched(h,'D retained tools')
 assert.equal(p.available(),true)
}
for(const mode of ['', 'auto','A','B','C','D']){
 const records={model_mode:mode,layout_mode:'auto',target_fps:'60',extreme_mode:'1'}
 const h=harness(records,{active:mode==='C'})
 try{
  await h.mount();await unsupported(h)
  assert.equal(records.model_mode,'D');assert.equal(records.model_route_v110,'D')
  assert.deepEqual(h.writes,[['model_mode','D'],['model_route_v110','D']],`legacy ${mode} must migrate once`)
  assert.equal(h.p.persistent,false,'D must not expose enabled hold or automatically recover it')
  if(mode==='C')assert.equal(h.p.hasHook,true,'legacy hook is detected while D runtime hold stays disabled')
 }finally{await h.close()}
 const restarted=harness(records)
 try{
  await restarted.mount();assert.equal(restarted.env.api.modelClass(restarted.p),'D');assert.deepEqual(restarted.writes,[],'migration must not repeat after restart');untouched(restarted,'migrated restart')
 }finally{await restarted.close()}
 console.log(`PASS X3S legacy ${mode||'missing'} -> D once; restart, no native/GPU/hold mutation, disabled controls and retained tools`)
}
for(const marker of ['auto','D']){
 const h=harness({model_mode:marker,model_route_v110:marker,layout_mode:'auto',target_fps:'60',extreme_mode:'1'})
 try{await h.mount();await unsupported(h);assert.deepEqual(h.writes,[])}finally{await h.close()}
 console.log(`PASS marked ${marker} remains D without repeat migration`)
}
for(const mode of ['A','B','C']){
 const records={model_mode:mode,model_route_v110:mode,layout_mode:'auto',target_fps:'60',extreme_mode:'0'}
 const h=harness(records,{allowNative:mode!=='A'})
 try{
  await h.mount();assert.equal(h.p.autoClass,'D');assert.equal(h.env.api.modelClass(h.p),mode)
  assert.equal(h.p.temporarilyUnsupported,false);assert.equal(h.env.api.nativeSafety().override,true)
  assert.equal(h.env.api.nativeSafety().blocked,false);assert.deepEqual(h.writes,[],'previously confirmed route must survive restart')
  assert.equal(h.loads.includes('fpsctl_rates117'),mode!=='A');assert.deepEqual(h.native.set,[]);assert.deepEqual(h.mutations,[])
 }finally{await h.close()}
 console.log(`PASS previously confirmed ${mode} survives mounted startup; no repeat migration or frame/GPU/hold writes`)
}
for(const failSave of ['model_route_v110','model_mode']){
 const records={model_mode:'C',layout_mode:'auto',target_fps:'60',extreme_mode:'0'}
 const first=harness(records,{failSave})
 try{await first.mount();assert.equal(first.env.api.modelClass(first.p),'D');untouched(first,'failed migration first launch')}finally{await first.close()}
 const restart=harness(records,{allowNative:true})
 try{
  await restart.mount()
  assert.equal(restart.env.api.modelClass(restart.p),'D',`failed ${failSave} write must not restore the unconfirmed legacy C route on next launch`)
  assert.equal(restart.env.api.nativeSafety().blocked,true);untouched(restart,'failed migration restart')
 }finally{await restart.close()}
 console.log(`PASS migration ${failSave} write failure cannot reauthorize legacy C after restart`)
}

import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
const read=f=>fs.readFileSync(f,'utf8')
const script=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>read(`view/${n}.js`)).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.page=').replace('__VERSION__','1.0.9')
const cases=[['280x936',936,280,270,34],['480x960',960,266,270,18],['480x800',800,254,270,6],['568x1210',568,1210,180,2],['720x1328',720,1328,180,1]]
const id='8001910000000099',rel='/miniapp/data/mini_app/pkg/'+id
let n=0
for (const [physical,width,height,direction,count] of cases){
 for(const base of ['/userdata','/userdisk','/userdisk/secondary']){
 for(const mode of ['auto','portrait','landscape']){
 const mock=cmd=>{
    const bounded=cmd.match(/^timeout -k 1 \d+ sh -c '([\s\S]*)'$/)
    if(bounded)cmd=bounded[1].split("'\\''").join("'")
    if(cmd.startsWith('get_pcba_version'))return 'RK3562_Y02_V0'
    if(cmd.startsWith('cat /etc/'))return JSON.stringify({screen:{width,height,direction}})
    if(cmd.startsWith('head -1 /sys/class/drm'))return physical
    if(cmd.includes('/layout_mode'))return mode
    if(cmd.includes('/target_fps'))return '50'
    return ''
 }
 const env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',setTimeout,clearTimeout,clearInterval,console:{warn(){}},aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',require:name=>{if(name==='bridge')return {Shell:{execAsync:async cmd=>({output:mock(cmd)})}};throw Error()},$dataDir:base+rel+'//data/'}
 vm.runInNewContext(script+'\nthis.safety=nativeSafety',env)
 const p=Object.assign(env.page.data(),env.page.methods,{playStartupEntry(){this.startupEntryDone=true;return Promise.resolve()},exitStartupScreen(finish){this.finishStartupScreen.call(this);if(finish)finish()}})
 for(const [key,get] of Object.entries(env.page.computed))Object.defineProperty(p,key,{get})
 await env.page.mounted.call(p)
 assert.equal(env.safety().blocked,false);assert.equal(env.safety().cls,'A')
 assert.equal(p.ready,true);assert.equal(p.dir,base+rel+'/data');assert.equal(p.sw,width);assert.equal(p.sh,height);assert.equal(p.fps,50)
 assert.equal(p.isPortraitV,mode==='auto'?height>width:mode==='portrait')
 if(mode==='portrait'||height>width){
  p.dismiss();p.openReboot();assert.equal(p.modal,'rebootChoice');assert.equal(p.rebootChoice,'');const option=p.rebootOptionStyle,body=p.bodyStyle;assert(parseInt(option.height)>=64,JSON.stringify({physical,width,height,mode,option,body}));assert(parseInt(option.height)*2+16<=parseInt(body.height)+1);assert(parseInt(body.height)+100<=height+20);p.dismiss();
 }
 p.onUnload();n++
 }}
 console.log('PASS',physical,'direction',direction,'logical',width,height,'historical rows',count)
}
console.log('PASS',n,'mocked page starts, 5 profiles x 3 data roots x 3 layouts')

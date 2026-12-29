const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const files=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle']
const code=files.map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.app=')
let clock=0,id=0,calls=0,release,raw='C0=1008000\ncapacity=85\nGPU=600000000'
const jobs=new Map(),add=(f,ms,period=0)=>{jobs.set(++id,{f,t:clock+ms,period});return id}
const env={console,Date:{now:()=>clock},setInterval:(f,ms)=>add(f,ms,ms),setTimeout:(f,ms)=>add(f,ms),clearInterval:k=>jobs.delete(k),clearTimeout:k=>jobs.delete(k),read:async()=>{calls++;return release?await new Promise(r=>release=r):raw}}
for(const n of ['aboutIcon','speakerMuted','speakerOpen','sleepSunOn','sleepSunOff','enhancementChevron','penTipOn','penTipOff','statusSpeakerOff','statusSpeakerOn','statusSleepOff','statusSleepOn','statusTipOff','statusTipOn'])env[n+'Img']=''
vm.runInNewContext(code+'\nsh=()=>read()',env)
const p=Object.assign(env.app.data(),env.app.methods,{_jobs:{},ready:true,modal:'motion',sw:960,sh:266})
for(const [k,get] of Object.entries(env.app.computed))Object.defineProperty(p,k,{get})
async function advance(ms){const limit=clock+ms;let wakes=0;while(jobs.size){const [k,j]=[...jobs].sort((a,b)=>a[1].t-b[1].t)[0];if(j.t>limit)break;clock=j.t;if(j.period){j.t+=j.period;wakes++}else jobs.delete(k);j.f();await Promise.resolve()}clock=limit;return wakes}
;(async()=>{
 await p.monitor();const cores=p.cores,battery=p.battery;await p.monitor();assert.equal(p.cores,cores);assert.equal(p.battery,battery)
 raw+='\ntemp=251';await p.monitor();assert.equal(p.cores,cores);assert.notEqual(p.battery,battery);assert.equal(p.battery.temp,25)
 raw='C0=1008999\ncapacity=85\nGPU=600000000\ntemp=251';const rounded=p.cores;await p.monitor();assert.equal(p.cores,rounded)
 release=true;const stale=p.monitor();await Promise.resolve();const count=calls;await p.monitor();assert.equal(calls,count);p.session++;release('C0=2000000\ncapacity=2');await stale;assert.equal(p.battery.capacity,85);assert.equal(p.polling,false);release=null
 p.visible=false;await p.monitor();assert.equal(calls,count);p.visible=true;raw='C0=2000000\ncapacity=2';await p.monitor();assert.equal(p.battery.capacity,2)
 console.log('PASS monitor: identical/rounded readings preserve identity; concurrent/hidden polls suppressed; stale session result discarded')
 p.playMotion();await advance(140);const start=clock,wakes=await advance(1000);assert(wakes<=30);const position=p.motionY;assert(position>0);await advance(1250);assert.equal(p.motionY,960-parseInt(p.pxMotion,10));p.closeMotion();assert.equal(jobs.size,0)
 console.log('PASS slider: '+wakes+' timer callbacks / '+(clock-start-1250)+'ms (baseline 125); final endpoint and cleanup retained')
 const restore=fs.readFileSync('src/pages/restore/restore.vue','utf8'),template=restore.split('</template>')[0]
 assert(/restoreIcon/.test(template)&&/笔上调度已经介入/.test(template));assert(!/opacity:0\.001/.test(restore));assert(!/restore_visual|releaseVisual|background-color:transparent/.test(restore));assert(!/setInterval|setTimeout/.test(restore))
 console.log('PASS restore UI: original intervention view restored; no transparency module or added timers')
})().catch(e=>{console.error(e);process.exitCode=1})

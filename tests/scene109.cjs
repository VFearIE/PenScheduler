const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict')
const code=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.app=')
async function test(fps){
 let clock=0,id=0,samples=0,bad=0,period=0
 const jobs=new Map(),add=(f,ms,period=0)=>{jobs.set(++id,{f,t:clock+ms,period});return id}
 const env={aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',console,Date:{now:()=>clock},setInterval:(f,ms)=>{period=ms;return add(f,ms,ms)},setTimeout:(f,ms)=>add(f,ms),clearInterval:k=>jobs.delete(k),clearTimeout:k=>jobs.delete(k),reject:()=>{bad++;throw Error('write')},sample:()=>{samples++;return 'V=16.62\nCPU=1416000'}}
 vm.runInNewContext(code+`\nthis.initialize=initNativeSafety;this.safety=nativeSafety;sh=async c=>c===MOTION_SAMPLE?sample():reject();save=setLevel=smoothPolicy=setStartup=require=reject`,env)
 await env.initialize('RK3562_Y02_V0');assert.equal(env.safety().blocked,false)
 const p=Object.assign(env.app.data(),env.app.methods,{_jobs:{},ready:true,startupScreen:false,sw:960,sh:266,fps,savedFps:fps,appliedFps:fps,autoClass:'A'});for(const [k,get] of Object.entries(env.app.computed))Object.defineProperty(p,k,{get})
 assert.deepEqual(Array.from(p.options.flat()),[60,50,40,30,20,10]);assert.equal(p.fpsTickCount,fps/5)
 for(const [selected,count] of [[10,2],[20,4],[30,6],[40,8],[50,10],[60,12]]){p.selectedFps=selected;assert.equal(p.fpsTickCount,count)}p.selectedFps=0;assert.equal(p.fpsTickCount,fps/5)
 async function advance(ms){const limit=clock+ms;while(jobs.size){let [k,j]=[...jobs].sort((a,b)=>a[1].t-b[1].t)[0];if(j.t>limit)break;clock=j.t;if(j.period)j.t+=j.period;else jobs.delete(k);j.f();await Promise.resolve();await Promise.resolve()}clock=limit}
 const run=()=>{p.openMotion();assert.equal(p.modal,'motionMenu');p.launchMotion('scene')}
 const done=()=>{assert.equal(p.modal,'');assert(!p.sceneShown);assert.equal(jobs.size,0);assert.equal(bad,0);assert.deepEqual([p.fps,p.appliedFps,p.savedFps],[fps,fps,fps]);assert(p.available())}
 run();await advance(6000);assert(p.sceneSpring);assert.equal(period,Math.floor(1000/fps));p.playScene();await advance(8539);assert.equal(p.modal,'scene');await advance(1);done();assert(samples>0)
 run();await advance(800);p.closeMotion();await advance(9000);done()
 run();await advance(6600);p.onHide();await advance(3000);p.visible=true;done()
 p.openMotion();p.launchMotion('motion');await advance(9100);assert.equal(p.modal,'motion');p.closeMotion();done()
 console.log('PASS',fps,'FPS, replay -> 8540ms auto-return, early exit, hide, slider loop, writes='+bad)
}
;(async()=>{for(const f of [10,20,30,40,50,60])await test(f)})().catch(e=>{console.error(e);process.exitCode=1})

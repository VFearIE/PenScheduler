const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict')
const code=['core','startup','page','actions','network','lifecycle'].map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace('export default','this.app=')
async function test(fps){
 let clock=0,id=0,samples=0,bad=0,period=0
 const jobs=new Map(),add=(f,ms,period=0)=>{jobs.set(++id,{f,t:clock+ms,period});return id}
 const env={aboutIconImg:'',console,Date:{now:()=>clock},setInterval:(f,ms)=>{period=ms;return add(f,ms,ms)},setTimeout:(f,ms)=>add(f,ms),clearInterval:k=>jobs.delete(k),clearTimeout:k=>jobs.delete(k),reject:()=>{bad++;throw Error('write')},sample:()=>{samples++;return 'V=16.62\nCPU=1416000'}}
 vm.runInNewContext(code+`\nsh=async c=>c===MOTION_SAMPLE?sample():reject();save=setLevel=smoothPolicy=setStartup=require=reject`,env)
 const p=Object.assign(env.app.data(),env.app.methods,{_jobs:{},ready:true,sw:960,sh:266,fps,savedFps:fps,appliedFps:fps});for(const [k,get] of Object.entries(env.app.computed))Object.defineProperty(p,k,{get})
 async function advance(ms){const limit=clock+ms;while(jobs.size){let [k,j]=[...jobs].sort((a,b)=>a[1].t-b[1].t)[0];if(j.t>limit)break;clock=j.t;if(j.period)j.t+=j.period;else jobs.delete(k);j.f();await Promise.resolve();await Promise.resolve()}clock=limit}
 const run=()=>{p.openMotion();assert.equal(p.modal,'motionMenu');p.launchMotion('scene')}
 const done=()=>{assert.equal(p.modal,'');assert(!p.sceneShown);assert.equal(jobs.size,0);assert.equal(bad,0);assert.deepEqual([p.fps,p.appliedFps,p.savedFps],[fps,fps,fps]);assert(p.available())}
 const step=Math.floor(1000/fps), total=Math.max(40,step*2)+Math.max(350,step*4)+5500+2650+Math.max(80,step*2)
 run();await advance(Math.max(40,step*2)+Math.max(350,step*4)+5500+step);assert(p.sceneSpring);assert.equal(period,Math.floor(1000/fps));p.playScene();await advance(total-1);assert.equal(p.modal,'scene');await advance(1);done();assert(samples>0)
 run();await advance(800);p.closeMotion();await advance(9000);done()
 run();await advance(6600);p.onHide();await advance(3000);p.visible=true;done()
 p.openMotion();p.launchMotion('motion');await advance(9100);assert.equal(p.modal,'motion');p.closeMotion();done()
 console.log('PASS',fps,'FPS',total+'ms auto-return; settle; replay/exit/hide; unchanged slider; writes='+bad)
}
;(async()=>{for(const f of [10,20,30,45,48,60])await test(f)})().catch(e=>{console.error(e);process.exitCode=1})

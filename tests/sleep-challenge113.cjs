const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const names=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'];
const source=names.map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
let now=0,saved=[],saveOk=true;const images=Object.fromEntries([...fs.readFileSync('view/core.js','utf8').matchAll(/^import (\w+) from .*images\//gm)].map(m=>[m[1],m[1]]));
const env={...images,console,Date:class extends Date{static now(){return now}},setTimeout,clearTimeout,setInterval,clearInterval,require(){throw Error('no native calls in reading flow')}};
vm.runInNewContext(source+'\nsave=async(d,k,v)=>{record(k,v);return writeOK()};',Object.assign(env,{record:(k,v)=>saved.push([k,v]),writeOK:()=>saveOk}));
function page(old={}){const p=Object.assign(env.root.data(),env.root.methods,{ready:true,startupScreen:false,visible:true,dir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',enhancementExpanded:true,sleepAvailable:true,_jobs:{},jobs:{},event(){},later(k,f){this.jobs[k]=f},...old});for(const [k,f] of Object.entries(env.root.computed))Object.defineProperty(p,k,{get:f});let updates=[];p.updateSleep=async x=>{updates.push(x);return true};return {p,updates}}
(async()=>{
 for(const entry of ['switch','information']){
  now=0;saved=[];const {p,updates}=page();if(entry==='switch')await p.toggleSleep();else p.showSleepInfo();assert.equal(p.sleepInfoLeft,3);now=2999;await p.closeSleepInfo();assert.equal(p.modal,'sleepInfo');assert.equal(saved.length,0);now=3000;await p.closeSleepInfo();assert.equal(p.modal,'');assert.equal(p.sleepSeen,true);assert.deepEqual(saved,[['sleep_seen','1']]);assert.equal(updates.length,0);await p.toggleSleep();assert.deepEqual(updates,[true]);p.onUnload();
 }
 console.log('PASS first switch/information both2999ms blocked/3000ms read; next explicit click enables; no physical-key challenge');
 for(const old of [{sleepSeen:true},{sleepSeen:true,sleepEnabled:true},{sleepEnabled:true,sleepSeen:false}]){const {p,updates}=page(old);await p.toggleSleep();assert.deepEqual(updates,[!old.sleepEnabled]);assert.notEqual(p.modal,'sleepInfo');p.onUnload()}
 const {p,updates}=page();await p.toggleSleep();p.onHide();now+=4000;p.onShow();await p.closeSleepInfo();assert.equal(p.sleepSeen,false);assert.equal(updates.length,0);p.onUnload();
 const failed=page();now=0;saveOk=false;failed.p.showSleepInfo();now=3000;await failed.p.closeSleepInfo();assert.equal(failed.p.sleepSeen,false);assert.equal(failed.p.modal,'info');failed.p.onUnload();saveOk=true;
 console.log('PASS old read flag/enabled user preserved; enabled can always switch off; cancelled/failed reading does not unlock');
 for(const text of ['powerKeyChallenge','powerKeyManual','startPowerKeyChallenge','sleepKeyVerified'])assert(!source.includes(text));
 const tpl=fs.readFileSync('view/template.html','utf8');assert(!/powerKey|电源键功能验证/.test(tpl));assert(source.includes('发现异常请关闭功能，恢复原厂策略，并建议上传运行日志。'));
 assert(!fs.readFileSync('tools/package.py','utf8').includes('assets/power-key-check'));console.log('PASS challenge removed from UI/native gate/build/package, red warning exact');
})().catch(e=>{console.error(e);process.exitCode=1});

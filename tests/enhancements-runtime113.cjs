const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const src=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
let now=10000,saved=0,updates=0;class Clock extends Date{static now(){return now}}
const e={console,Date:Clock,setTimeout,clearTimeout,setInterval,clearInterval,aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',};
vm.runInNewContext(src+"\nsave=async()=>{savedCount();return true};",Object.assign(e,{savedCount(){saved++}}));
function page(w,h,p){const x=Object.assign(e.root.data(),e.root.methods,{ready:true,visible:true,dir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',_jobs:{},_timers:{},sw:w,sh:h,isPortraitV:p,later(n,f){this._timers[n]=f}});for(const [k,f] of Object.entries(e.root.computed))Object.defineProperty(x,k,{get:f});return x}
(async()=>{
 for(const [w,h] of [[936,280],[960,266],[800,254],[568,1210],[720,1328]])for(const portrait of [false,true]){
  const p=page(w,h,portrait),fps=p.cardStyle(1),d=p.enhancementDimension;
  assert(Math.abs((portrait?d.height:d.width)-(portrait?parseInt(fps.height):parseInt(fps.width))/2)<=1);
  assert.equal(p.enhancementVisible,0);assert.equal(p.enhancementFeatureCount,3);p.toggleEnhancements();assert(p.enhancementExpanded);
  const a=p.enhancementWrapStyle;assert.equal(parseInt(portrait?a.height:a.width),(portrait?d.height:d.width)*(p.enhancementFeatureCount+1)+8*p.enhancementFeatureCount);
  assert.equal(parseInt(portrait?a.width:a.height),portrait?d.width:d.height);
  p._timers.enhancementCard0();assert.equal(p.enhancementVisible,1);p._timers.enhancementCard1();assert.equal(p.enhancementVisible,3);
  assert.equal(p.enhancementChevronStyle.transform,portrait?'rotate(-90deg)':'rotate(-180deg)');
  p.toggleEnhancements();assert.equal(p.enhancementVisible,1);p._timers.enhancementCard0();assert.equal(p.enhancementVisible,0);
  assert.equal(p.enhancementChevronStyle.transform,portrait?'rotate(90deg)':'rotate(0deg)');
  p.toggleEnhancements();p.clearEnhancementAnimation();assert.equal(p.enhancementVisible,3);
 }
 const p=page(936,280,false);p.enhancementExpanded=true;p.updateSleep=async next=>{updates++;return true};p.readSleep=async()=>{p.sleepAvailable=true};
 let challenges=0;p.startPowerKeyChallenge=async()=>{challenges++;p.modal='powerKeyChallenge'};
 await p.toggleSleep();assert.equal(p.modal,'sleepInfo');assert.equal(updates,0);now+=9999;await p.closeSleepInfo();assert.equal(saved,0);assert.equal(p.modal,'sleepInfo');now++;await p.closeSleepInfo();assert.equal(challenges,1);assert.equal(saved,0);assert.equal(p.modal,'powerKeyChallenge');p.dismiss();p.sleepKeyVerified=true;await p.toggleSleep();assert.equal(updates,1);assert.equal(p.sleepEnabled,true);
 p.enhancementExpanded=false;await p.toggleSleep();assert.equal(updates,1);console.log('PASS 10 layout modes half-size and single-axis3half expansion, sequence, arrow rotation/reversal/hide settlement; first sleep interaction0 writes,9999ms blocked,10000ms ack,explicit toggle,collapsed action denied');
})().catch(x=>{console.error(x);process.exitCode=1});

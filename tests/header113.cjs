const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const src=(fs.readFileSync('view/page.js','utf8').split('    methods:{')[0]+'    methods:{}\n}').replace(/^export default/m,'this.root=');
const e={APP_VERSION:'1.1.3',RELEASE:'2026-12-23',aboutIconImg:'',speakerOpenImg:'',speakerMutedImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',LEVELS:[60,48,45,30,20,10],MODES:[],HINT:'',readings:()=>({b:{}})};vm.runInNewContext(src,e);
for(const [w,h] of [[936,280],[960,266],[800,254],[568,1210],[720,1328],[412,915],[280,936],[240,240]]){
 const p=Object.assign(e.root.data(),{sw:w,sh:h,isPortraitV:h>w});for(const[k,f]of Object.entries(e.root.computed))Object.defineProperty(p,k,{get:f});
 assert.equal(p.statusBarStacked,w<650);assert.equal(parseInt(p.barStyle.height),w<650?51:37);assert(parseInt(p.railStyle.top)>=p.headerHeight);
 p.sleepState='已关闭';p.sleepNativeStatus={ok:true,protected:false,user:false,assist:false};assert.equal(p.sleepReadout,'原厂');
 p.sleepNativeStatus={ok:true,protected:true,user:false,assist:true};assert.equal(p.sleepReadout,'禁用','assist protection counts while user is off');
 p.sleepNativeStatus={ok:false,protected:false};assert.equal(p.sleepReadout,'待确认');
 p.sleepState='已启用';p.sleepNativeStatus={ok:true,protected:true,user:true};assert.equal(p.sleepReadout,'禁用');
}
const t=fs.readFileSync('view/template.html','utf8');assert(t.includes('statusSpeakerOff'));assert(t.includes('statusSleepOff'));assert(t.includes('statusTipOff'));assert(t.includes('headerFps'));assert(t.includes('headerClock'));
assert(fs.readFileSync('view/core.js','utf8').includes('禁用原厂系统休眠后'));
console.log('PASS header eight sizes: stacked narrow layout, rail below header, OEM/disabled/unknown including assist owner; silent labels and sleep copy');

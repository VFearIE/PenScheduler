const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const page=fs.readFileSync('view/page.js','utf8');const src=(page.slice(page.indexOf('export default')).split('    methods:{')[0]+'    methods:{}\n}').replace(/^export default/m,'this.root=');
const e={px:n=>Math.round(n)+'px',ProbeDriver:{},APP_VERSION:'1.1.3',RELEASE:'2026-12-23',aboutIconImg:'',speakerOpenImg:'',speakerMutedImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',LEVELS:[60,50,40,30,20,10],MODES:[],HINT:'',readings:()=>({b:{}}),modelClass:p=>p.modelMode==='auto'?(p.autoClass||'未知'):p.modelMode};vm.runInNewContext(src,e);
for(const [w,h] of [[480,480],[540,1168],[1000,300],[412,915],[1366,1024],[1920,1080],[936,280],[960,266],[800,254],[568,1210],[720,1328],[280,936],[240,240]]){
 const p=Object.assign(e.root.data(),{sw:w,sh:h,isPortraitV:h>w});for(const[k,f]of Object.entries(e.root.computed))Object.defineProperty(p,k,{get:f});
 assert.equal(p.statusBarStacked,w<650);if(w===568||w===720)assert.equal(p.headerTwoLines,false,'portrait battery/time must share icons row inside 9% R-corner insets');if(w<=280)assert.equal(p.headerTwoLines,true,'genuinely narrow canvases keep bounded fallback');assert.equal(parseInt(p.barStyle.height),w<650?51:37);assert(parseInt(p.railStyle.top)>=p.headerHeight);if(p.headerTwoLines){assert.equal(p.headerStatusStyle.alignItems,'flex-end');assert.equal(p.headerMetaStyle.alignSelf,'flex-end');assert.equal(p.headerMetaStyle.justifyContent,'flex-end')}else assert.equal(p.headerStatusStyle.alignItems,'center');
 for(const model of ['A','B','C','D','未知']){p.modelMode=model;assert.equal(p.enhancementFeatureCount,4,'touch enhancement stays visible for '+model);assert(parseInt(p.headerStatusIconStyle.width)<=16,'four icons use compact widths');if(w<320)assert.equal(parseInt(p.headerStatusIconStyle.width),14)}
 p.sleepState='已关闭';p.sleepNativeStatus={ok:true,protected:false,user:false,assist:false};assert.equal(p.sleepReadout,'原厂');
 p.sleepNativeStatus={ok:true,protected:true,user:false,assist:true};assert.equal(p.sleepReadout,'禁用','assist protection counts while user is off');
 p.sleepNativeStatus={ok:false,protected:false};assert.equal(p.sleepReadout,'待确认');
 p.sleepState='已启用';p.sleepNativeStatus={ok:true,protected:true,user:true};assert.equal(p.sleepReadout,'禁用');
}
const t=fs.readFileSync('view/template.html','utf8');assert(t.includes('statusSpeakerOff'));assert(t.includes('statusSleepOff'));assert(t.includes('statusTipOff'));assert(t.includes('headerFps'));assert(t.includes('touchGainEnabled ? statusTouchOn : statusTouchOff'));assert(t.includes('v-if="enhancementFeatureCount > 3"'));assert(t.includes('headerClock'));
const capsule=t.slice(t.indexOf('<div class="statusIconGroup">'),t.indexOf('<div class="headerFps"'));
assert(capsule.includes('{{ touchGainFactorText }}'),'ratio belongs inside existing status capsule');assert(!capsule.includes('statusTouchTextOn'));
assert(!t.includes('旧日志'));assert(!t.includes("askConfirm('clean')"));assert(!t.includes('cleanBtn'));assert(t.includes('@click="openTouchGainSettings"'));
assert(fs.readFileSync('view/core.js','utf8').includes('禁用原厂系统休眠后'));
console.log('PASS header thirteen sizes: all-model compact four icons and shared-capsule ratio; rail below header; sleep owners and tool entry');

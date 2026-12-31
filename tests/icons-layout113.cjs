const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const page=fs.readFileSync('view/page.js','utf8');const src=(page.slice(page.indexOf('export default')).split('    methods:{')[0]+'    methods:{}\n}').replace(/^export default/m,'this.root=');const e={px:n=>Math.round(n)+'px',ProbeDriver:{},APP_VERSION:'1.1.3',RELEASE:'2026-12-23',aboutIconImg:'',speakerOpenImg:'',speakerMutedImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',LEVELS:[60,50,40,30,20,10],MODES:[],HINT:'',readings:()=>({b:{}})};for(const n of ['statusSpeakerOff','statusSpeakerOn','statusSleepOff','statusSleepOn','statusTipOff','statusTipOn'])e[n+'Img']='';vm.runInNewContext(src,e);
for(const [w,h,portrait] of [[936,280,false],[960,266,false],[800,254,false],[568,1210,true],[720,1328,true],[960,266,true]]){
 const p=Object.assign(e.root.data(),{sw:w,sh:h,isPortraitV:portrait});for(const[k,f]of Object.entries(e.root.computed))Object.defineProperty(p,k,{get:f});
 const d=p.enhancementDimension,b=p.enhancementEntryBodyStyle,t=p.enhancementTitleStyle,a=p.enhancementArrowAnchorStyle;
 assert.equal(parseInt(t.width),Math.round((d.width-20)*(portrait?.3:1)));assert.equal(parseInt(t.height),Math.round((d.height-34)*(portrait?1:.3)));
 const cx=parseFloat(a.left)+parseFloat(a.width)/2,cy=parseFloat(a.top)+parseFloat(a.height)/2;
 assert(Math.abs(cx-(d.width-20)*(portrait?.58:.5))<=1);assert(Math.abs(cy-(d.height-34)*(portrait?.5:.65))<=1);
 const before=JSON.stringify(a);p.enhancementExpanded=true;assert.equal(JSON.stringify(p.enhancementArrowAnchorStyle),before);assert.equal(p.enhancementChevronStyle.transformOrigin,'50% 50%');
}
const tpl=fs.readFileSync('view/template.html','utf8');assert.equal((tpl.match(/class="speakerSlashTrack"/g)||[]).length,2);assert(!tpl.includes('无声 · 休眠'));assert(!tpl.includes('点击查看增强设置'));assert(tpl.includes("'点击收起' : '点击展开'"));
console.log('PASS entry 30/70 zones, two-line title, portrait arrow shift, fixed rotation center six layouts; shared silent/sun slash reference; concise footer');

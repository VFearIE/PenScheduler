const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm')
const Vue=require('aiot-vue-cli/cli-libs/vue/dist/vue.runtime.common.prod.js')
const text=f=>fs.readFileSync(f,'utf8')
const html=text('view/template.html'),style=text('src/pages/index/index.less')
const parts=['core','journal','assist','internal-debug','startup','speaker','awake','pen-tip','touch-gain','reset','desktop','page','actions','network','lifecycle']
const src=parts.map(n=>text(`view/${n}.js`)).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=')
let id=0,time=0
const jobs=new Map(),env={console,Date:{now:()=>time},setTimeout(fn,ms){jobs.set(++id,{fn,due:time+ms});return id},clearTimeout(k){jobs.delete(k)},require(){throw Error('no device calls')}}
for(const [,name] of text('view/core.js').matchAll(/^import (\w+) from .*\.png'/gm))env[name]=''
vm.runInNewContext(src,env)
const modes=[...new Set(Array.from(html.matchAll(/popup.modal === '([^']+)'/g),m=>m[1]))]
assert.equal(modes.length,20)
assert.equal((html.match(/:class="popupShell"/g)||[]).length,2)
assert.equal((html.match(/:class="popupContent"/g)||[]).length,2)
assert.equal((html.match(/:class="popupVeil"/g)||[]).length,2)
assert.equal((html.match(/class="speakerImage" :class="\w+ \? 'symbolLive'/g)||[]).length,4)
assert(!style.includes(':active'))
for(const part of ['sheetOut','contentOut','veilOut','dismissShield','symbolLive'])assert(style.includes('.'+part+' '))
const tick=()=>Vue.nextTick()
async function advance(ms){await tick();const end=time+ms;while(true){const pair=[...jobs].sort((a,b)=>a[1].due-b[1].due)[0];if(!pair||pair[1].due>end)break;time=pair[1].due;jobs.delete(pair[0]);pair[1].fn();await tick()}time=end}
async function run(){
 const {data,methods,computed,watch}=env.root
 const p=new Vue({data,methods,computed,watch});p._jobs={};p.startupScreen=false;p.ready=true;await tick()
 for(const [sw,sh,width] of [[936,280,814],[960,266,828],[800,254,768],[568,1210,500],[720,1328,500],[412,915,396]]){
  Object.assign(p,{sw,sh,isPortraitV:sh>sw})
  assert.equal(p.cardStyle(4).width,width+'px')
  if(sh>sw)assert(parseInt(p.railStyle.width)>=width)
  else assert.equal(p.aboutStyle('thanks').width,'312px')
 }
 assert.match(text('src/pages/about/about.vue'),/\.creditsWindow\s*\{width:92%;(?!max-width)/)
 console.log('PASS about widths 814/828/768/500/500/396, credits 312px and 92%')
 for(const mode of modes){
  if(mode==='assistWait'){p.modal='assist';p.assistBusy='续期'}else p.show(mode,'标题','正文')
  await advance(0);assert.equal(p.popup.modal,mode);assert.equal(p.popup.phase,'opening');await advance(30)
  assert.equal(p.popupShell,'entered');assert.equal(p.popupContent,'contentIn');assert.equal(p.popupVeil,'veilFull')
  if(mode==='assistWait')p.assistBusy='';else p.dismiss()
  await advance(0);assert.equal(p.popupShell,'sheetOut');assert.equal(p.popupContent,'contentOut');assert.equal(p.popupVeil,'veilOut')
  await advance(189);assert.equal(p.popup.modal,mode);await advance(1);assert.equal(p.popup.modal,'');p.modal='';await tick()
 }
 assert.match(html,/:key="popup.modal"[^>]*@click="noop"/)
 assert.match(html,/v-if="selectionBackdropVisible"[^>]*class="selectionBackdrop"[^>]*@touchend="endSelectionBackdrop"[^>]*@click="clickSelectionBackdrop"/)
 assert.match(style,/\.selectionBackdrop\s*\{[^}]*position:absolute[^}]*z-index:0/)
 assert.match(style,/\.sheet\s*\{[^}]*position:relative[^}]*z-index:1/)
 for(const mode of ['layout','model']){
  p.show(mode,'选择');await advance(30);p.modelMode='auto';p.layoutMode='auto'
  p.closeSelectionBackdrop();await advance(0);assert.equal(p.modal,'');assert.equal(p.popup.modal,mode);assert.equal(p.popup.phase,'out')
  p.closeSelectionBackdrop();await advance(189);assert.equal(p.popup.modal,mode);await advance(1);assert.equal(p.popup.modal,'');assert.equal(p.modelMode,'auto');assert.equal(p.layoutMode,'auto')
 }
 for(const mode of ['wait','assistWait']){
  p.show(mode,'保持');await advance(30);p.closeSelectionBackdrop();assert.equal(p.modal,mode);p.dismiss();await advance(190)
 }
 p.show('model','忙碌');await advance(30);p.busy='model';p.closeSelectionBackdrop();assert.equal(p.modal,'model');p.busy='';p.dismiss();await advance(190)
 p.show('layout','切换');await advance(30);p.show('confirm','确认');p.closeSelectionBackdrop();assert.equal(p.modal,'confirm');await advance(220);assert.equal(p.popup.modal,'confirm');p.dismiss();await advance(190)
 console.log('PASS selection backdrop: layout/model animated exit, repeated clicks safe, panel isolated from backdrop sibling, wait/busy/transition protected')
 const point=(x,y)=>({touches:[{clientX:x,clientY:y}]})
 const ended=(x,y)=>({touches:[],changedTouches:[{clientX:x,clientY:y}]})
 for(const mode of ['layout','model']){
  p.show(mode,'原生轻触');await advance(30);assert(p.selectionBackdropVisible)
  p.beginSelectionBackdrop(point(8,9));p.endSelectionBackdrop(ended(9,10));await advance(0)
  assert.equal(p.modal,'');assert.equal(p.popup.phase,'out');assert.equal(p.popup.modal,mode)
  p.clickSelectionBackdrop();await advance(189);assert.equal(p.popup.modal,mode);await advance(1);assert.equal(p.popup.modal,'')
 }
 p.show('layout','拖动');await advance(30);p.beginSelectionBackdrop(point(1,1));p.moveSelectionBackdrop(point(40,1));p.endSelectionBackdrop(ended(40,1));p.clickSelectionBackdrop();assert.equal(p.modal,'layout')
 p.beginSelectionBackdrop(point(1,1));p.cancelSelectionBackdrop();p.endSelectionBackdrop(ended(1,1));p.clickSelectionBackdrop();assert.equal(p.modal,'layout')
 p.beginSelectionBackdrop({touches:[{clientX:1,clientY:1},{clientX:2,clientY:2}]});p.endSelectionBackdrop(ended(1,1));p.clickSelectionBackdrop();assert.equal(p.modal,'layout')
 p.beginSelectionBackdrop(point(1,1));await advance(1201);p.endSelectionBackdrop(ended(1,1));p.clickSelectionBackdrop();assert.equal(p.modal,'layout')
 p.beginSelectionBackdrop(point(1,1));p.visible=false;await tick();assert.equal(p._selectionBackdropTouch,null);p.visible=true;await advance(30);p.endSelectionBackdrop(ended(1,1));assert.equal(p.modal,'layout');p.dismiss();await advance(190)
 p.show('model','跨框');await advance(30);p.beginSelectionBackdrop(point(1,1));p.show('layout','下一框');await advance(220);p.endSelectionBackdrop(ended(1,1));assert.equal(p.modal,'layout');p.dismiss();await advance(190)
 p.show('layout','点击兼容');await advance(30);await advance(450);p.clickSelectionBackdrop();await tick();assert.equal(p.modal,'');assert.equal(p.popup.phase,'out');await advance(190)
 const native=(x,y,count=1)=>({type:'touchstart',changedTouches:Array.from({length:count},(_,identifier)=>({identifier,pageX:x,pageY:y,screenX:x,screenY:y}))})
 const compiler=require('aiot-vue-cli/cli-libs/vue/packages/weex-template-compiler')
 const actual=compiler.compile('<div'+html.split('v-if="selectionBackdropVisible"')[1].split('></div>')[0]+vEnd())
 function vEnd(){return '></div>'}
 assert.deepEqual(actual.errors,[])
 assert(!actual.render.includes('stopPropagation'),'native callbacks must not unconditionally invoke browser Event methods')
 for(const mode of ['layout','model']){
  p.show(mode,'原厂changedTouches');await advance(30)
  const context={pageStyle:p.pageStyle,_c:(tag,data)=>data}
  for(const key of ['beginSelectionBackdrop','moveSelectionBackdrop','endSelectionBackdrop','cancelSelectionBackdrop','clickSelectionBackdrop'])context[key]=p[key]
  const vnode=Function(actual.render).call(context)
  vnode.on.touchstart(native(10,120));vnode.on.touchend({...native(11,121),type:'touchend'});await tick()
  assert.equal(p.modal,'');assert.equal(p.popup.phase,'out');await advance(190)
 }
 p.show('layout','原厂拖动');await advance(30)
 p.beginSelectionBackdrop(native(1,1));p.moveSelectionBackdrop(native(30,1));p.endSelectionBackdrop(native(30,1));assert.equal(p.modal,'layout')
 p.beginSelectionBackdrop(native(1,1,2));p.endSelectionBackdrop(native(1,1));assert.equal(p.modal,'layout')
 p.beginSelectionBackdrop(native(1,1));p.moveSelectionBackdrop(native(1,1,2));p.endSelectionBackdrop(native(1,1));assert.equal(p.modal,'layout')
 p.dismiss();await advance(190)
 console.log('PASS actual Weex-compiled listeners accept Falcon plain changedTouches events; native drag and multitouch remain protected')
 console.log('PASS dedicated native backdrop touchend: both selection dialogs animate out, drag/cancel/multitouch/longpress/stale gestures/synthetic clicks suppressed; click-only fallback retained')
 // Blank tap takes the cancellation branch, never confirm/save/read acknowledgement.
 for(const mode of ['confirm','rebootChoice','motionMenu','touchGainSettings','startupFailed','resetFailed','info','unsupported','result']){
  p.show(mode,'可关闭');await advance(30);assert(p.selectionBackdropVisible)
  p.suppText='draft';p.touchGainDraftTenths=41;p.action='poweroff'
  p.beginSelectionBackdrop(native(8,50));p.endSelectionBackdrop(native(9,51));await tick()
  assert.equal(p.modal,'');assert.equal(p.popup.phase,'out');assert.equal(p.touchGainFactor,2.9)
  await advance(190)
 }
 p.show('confirm','还原取消');p.action='reset';p.resetLeft=3;p._resetDue=time+3000;await advance(30)
 p.closeSelectionBackdrop();assert.equal(p.modal,'');assert.equal(p._resetDue,0);await advance(190)
 p.show('modelRisk','机型取消');p.pendingModel='C';p._riskDue=time+5000;await advance(30)
 p.closeSelectionBackdrop();assert.equal(p.modal,'model');assert.equal(p.pendingModel,'');assert.equal(p._riskDue,0);await advance(220);p.dismiss();await advance(190)
 let noteResult=null;const noteResolve=v=>{noteResult=v};p._resolve=noteResolve;p.show('note','取消上传');p.busy='upload';await advance(30)
 assert(!p.selectionBackdropVisible);p.closeSelectionBackdrop();assert.equal(noteResult,null);assert.equal(p._resolve,noteResolve);assert.equal(p.modal,'note')
 p.beginSelectionBackdrop(native(8,50));p.endSelectionBackdrop(native(9,51));p.clickSelectionBackdrop();assert.equal(p.modal,'note');assert.equal(noteResult,null)
 p.finishNote(false);assert.equal(noteResult,false);assert.equal(p._resolve,null);assert.equal(p.modal,'');p.busy='';await advance(190)
 for(const loading of [false,true]){
  p.show('ann','公告保留');p.annIsNew=true;p.annLoading=loading;await advance(30)
  assert(!p.selectionBackdropVisible);p.closeSelectionBackdrop();p.beginSelectionBackdrop(native(8,50));p.endSelectionBackdrop(native(9,51));p.clickSelectionBackdrop()
  assert.equal(p.modal,'ann');assert(p.annIsNew);p.annLoading=false;p.dismiss();await advance(190)
 }
 assert(html.includes('@click="closeAnnouncement"'));assert(html.includes('@click="finishNote(false)"'));assert(html.includes('@click="finishNote(true)"'))
 for(const mode of ['silentInfo','sleepInfo','penTipInfo','touchGainInfo','wait','assistWait']){
  p.show(mode,'不可取消');await advance(30);assert(!p.selectionBackdropVisible);p.closeSelectionBackdrop();assert.equal(p.modal,mode);p.dismiss();await advance(190)
 }
 for(const state of ['_imeOverlay','_imeOpening','_uuid']){
  p.show('touchGainSettings','输入法');await advance(30);p[state]=true;p.closeSelectionBackdrop();assert.equal(p.modal,'touchGainSettings');p[state]=null;p.dismiss();await advance(190)
 }
 console.log('PASS cancellable popup matrix: other cancels retained; announcement/note ignore blank taps, original note cancel button resolves false; reading/wait/IME blocked')
 p.show('rebootChoice','重启');await advance(360);p.pickReboot('softReboot');await tick();assert.equal(p.popup.choice,'softReboot');p.confirmRebootChoice();await tick()
 assert.equal(p.modal,'confirm');assert.equal(p.popup.modal,'rebootChoice');assert.equal(p.popup.phase,'out');await advance(220);assert.equal(p.popup.action,'softReboot');assert.equal(p.popup.phase,'in')
 p.dismiss();p.show('wait','整理');await advance(220);assert.equal(p.popup.title,'整理');p.show('wait','上传');await tick();assert.equal(p.popup.phase,'out');p.show('result','完成');await advance(220);assert.equal(p.popup.title,'完成')
 p.dismiss();await advance(20);const stale=jobs.get(p._jobs.popupFrame).fn;p.visible=false;await tick();assert.equal(p.popup.modal,'');p.visible=true;p.show('note','补充说明');await advance(30);stale();await tick();assert.equal(p.popup.modal,'note')
 p.message='更新';await tick();assert.equal(p.popup.message,'更新');p.visible=false;await tick();assert.equal(p.popup.modal,'');p.visible=true;await advance(30);assert.equal(p.popup.modal,'note')
 p.dismiss();await advance(200);p.startupScreen=true;p.show('wait','读取');await advance(50);assert.equal(p.popup.modal,'');p.startupScreen=false;p.dismiss();await tick();assert.equal(p.popup.modal,'')
 p.show('info','闪开');await advance(10);p.dismiss();await advance(5);p.show('ann','公告');await advance(220);assert.equal(p.popup.modal,'ann');assert.equal(p.popup.phase,'in');p.dead=true;await advance(400);assert.equal(p.popup.modal,'');assert.equal(jobs.size,0)
 console.log('PASS Vue',Vue.version,'20 popup entry/exit pairs, chained confirm, supersession, stale callbacks, hide/show, startup and disposal')
}
run().catch(e=>{console.error(e);process.exitCode=1})

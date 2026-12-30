const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm')
const Vue=require('aiot-vue-cli/cli-libs/vue/dist/vue.runtime.common.prod.js')
const compiler=require('aiot-vue-cli/cli-libs/vue/packages/weex-template-compiler')
const read=f=>fs.readFileSync(f,'utf8')
const source=['core','journal','assist','internal-debug','startup','speaker','awake','pen-tip','touch-gain','reset','desktop','page','actions','network','lifecycle'].map(n=>read(`view/${n}.js`)).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=')
const env={console,setTimeout,clearTimeout,require(){throw Error('unexpected device call')}}
for(const [,name] of read('view/core.js').matchAll(/^import (\w+) from .*\.png'/gm))env[name]=''
vm.runInNewContext(source,env)
const html=read('view/template.html').split('<template>')[1].split('</template>')[0]
const compiled=compiler.compile(html)
assert.deepEqual(compiled.errors,[])
for(const key of ['overFling','overScroll','scrollEventInterval','offsetAccuracy'])assert.equal(compiled.render.split('"'+key+'"').length,2)
assert(!html.match(/navDot|navDash/));assert(!html.match(/<scroller class="rail"[^>]*@touch/))
const {data,computed,methods,watch,components}=env.root
const next=()=>Vue.nextTick()
Vue.prototype.__patch__=()=>({})
async function test(){
 const p=new Vue({data,computed,methods,watch,components});p._jobs={}
 Object.assign(p,{startupScreen:false,ready:true,shown:5});await next()
 let renders=0,surfaces=0,meters=0
 const root=new Vue({render(h){renders++;return h('div',{attrs:{axis:p.railAxis,ink:p.railInk}})}});root.$mount()
 function child(c,count){const x=new (Vue.extend({...c,render(h){count();return c.render.call(this,h)}}))({propsData:{ink:p.railInk,vertical:false}});x.$mount();return x}
 const meter=child(components.RailMeter,()=>meters++),surface=child(components.RailSurface,()=>surfaces++)
 const before=[renders,surfaces,meters]
 const emit=(pos,size=p.railContent,s=p.railEvents)=>s.move({contentOffset:{[s.axis]:pos},contentSize:{[s.axis==='x'?'width':'height']:size}})
 for(let i=0;i<=100;i++){emit(p.railRange*i/100);await next()}
 assert.equal(renders,before[0]);assert.equal(surfaces,before[1]);assert(meters>before[2]+90)
 emit(-18);await next();assert(surfaces>before[1]);assert.equal(renders,before[0]);assert.match(surface._vnode.data.style.transform,/scaleX\(1\./)
 console.log('PASS Vue '+Vue.version+' 101 legal samples: 0 parent, 0 surface redraws, meter updates '+(meters-before[2]-1))
 for(const [w,h] of [[936,280],[960,266],[800,254],[568,1210],[720,1328],[412,915],[240,240]])for(const vertical of [true,false]){
  const prev=p.railEvents
  Object.assign(p,{sw:w,sh:h,isPortraitV:vertical});await next();const s=p.railEvents,max=p.railRange,span=vertical?24:28
  if(prev.axis!==s.axis){emit(300,1000,prev);assert.equal(p._railSample.offset,0)}
  assert(p.railActive&&max>0);assert.equal(p.railStyle.flexDirection,vertical?'column':'row')
  for(const raw of [0,max/2,max*.88,max-2,max+4,max+18,max+8,max+1,max,max-1,25,0,-3,-22,-5,8,max/3]){
   emit(raw);const ink=p.railInk,m=p._railSample
   assert.equal(m.offset,Math.max(0,Math.min(raw,max)));assert.equal(m.excess,raw-m.offset)
   assert.equal(m.fraction,m.offset/max);assert(ink.position>=0&&ink.position+ink.length<=span+.00001)
   assert.equal(ink.zoom>1,!!m.excess);assert(ink.zoom<=1.094)
   if(raw<0)assert.equal(ink.pivot,s.view);if(raw>max)assert.equal(ink.pivot,0)
  }
  const pull=parseInt(p.railPull),fling=parseInt(p.railFling)
  if(w===936&&!vertical)assert.deepEqual([pull,fling],[300,200])
  if(w===936&&vertical)assert.deepEqual([pull,fling],[61,89])
  assert(pull<=s.view*.34+1&&fling<=s.view*.38+1)
  // Native samples after release, with no touch events. Check layout keys in actual render output.
  const node=(tag,data,children)=>({tag,style:data.style,children})
  const dimensions=()=>{
   const track=components.RailMeter.render.call({vertical,ink:p.railInk},node)
   const slide=track.children[0],thumb=slide.children[0]
   return [track,slide,thumb].map(n=>[n.style.width,n.style.height])
  }
  assert.equal(p.railBox.width,p.railStyle.width);assert.equal(p.railBox.height,p.railStyle.height)
  const fixed=dimensions();assert.deepEqual(fixed[0],vertical?['4px','24px']:['28px','4px'])
  for(const sign of [-1,1]){
   const boundary=sign<0?0:max
   for(const delta of [-52,-24,-4,0,8,21,32,40,36,22,9,3,1,0]){
    emit(boundary+sign*delta);await next()
    assert.deepEqual(dimensions(),fixed)
    assert.equal(p.railEvents,s)
    assert.equal(p._railSample.excess,delta>0?sign*delta:0)
    assert.equal(p.railInk.zoom>1,delta>0)
   }
   s.end({});assert.equal(p.railInk.zoom,1);assert.equal(p.railInk.pivot,0)
   let last=0
   for(let i=1;i<=pull;i++){
    emit((sign<0?0:max)+sign*i)
    const movement=i-(p.railInk.zoom-1)*(s.view-i)
    assert(movement>=last-.001);last=movement
    assert.equal(p.railInk.position,sign<0?0:span-p.railInk.length)
   }
   assert.equal(p.railInk.zoom,1.094)
   s.end({});assert.equal(p.railInk.zoom,1)
  }
  emit(-15);s.end({type:'scrollend'});assert.equal(p.railInk.zoom,1);assert.equal(p.railInk.position,0)
  emit(max+11);s.end({contentOffset:{[s.axis]:max}});assert.equal(p.railInk.position+p.railInk.length,span)
  emit(-7);p.visible=false;await next();assert.equal(p.railInk.zoom,1);assert.equal(p.railPull,'0px')
  p.visible=true;await next();emit(-20,s.content,s);assert.equal(p.railInk.zoom,1)
  emit(max/2);p.enhancementExpanded=true;await next();assert(p.railRange>max);assert.equal(p._railSample.offset,max/2)
  const midway=p.railContent-70;emit(12,midway);assert.equal(p._railSample.fraction,12/(midway-s.view))
  emit(p.railRange);p.enhancementExpanded=false;await next();assert.equal(p._railSample.offset,max);assert.equal(p.railInk.zoom,1)
  emit(-10);p.modal='layout';await next();assert.equal(p.railInk.zoom,1);assert(!p.railActive);p.modal='';p.clearPopup();await next()
  emit(-19,s.view);assert.equal(p.railInk.length,span);assert.equal(p.railInk.zoom,1);assert.equal(p._railSample.fraction,0)
 }
 const pending=[]
 p.$page={$dom:{getComponentRect(){return {result:true,size:{width:2112}}}}};p.$refs.railSurface={$el:{}}
 const original=p.later;p.later=(name,fn)=>{if(name==='railLayout')pending.push(fn)}
 p.sw=936;p.sh=280;p.isPortraitV=false;await next();emit(300)
 p.enhancementExpanded=true;p.enhancementAnimation='opening';await next()
 assert.equal(pending.length,1);pending.shift()();assert.equal(p._railSample.content,2112);assert.equal(p._railSample.offset,300)
 p.visible=false;await next();const hidden=p._railSample;pending.shift()();assert.equal(p._railSample,hidden)
 p.visible=true;p.enhancementAnimation='idle';p.enhancementExpanded=false;p.later=original;await next()
 console.log('PASS measured reflow at rest, pending measurement invalidated on hide')
 p.sw=480;p.sh=2600;p.isPortraitV=true;await next();assert.equal(p.railRange,0);assert.equal(p.railFling,'0px');assert.equal(p.railInk.length,24)
 const old=p.railEvents;p.dead=true;await next();emit(55,4000,old);assert.equal(p.railInk.length,24)
 for(const x of [root,p,meter,surface])x.$destroy()
 console.log('PASS Weex bindings, 14 axis/size traces, contact, reversal, fling, modal, hide, stale callbacks, reflow, zero range, teardown')
}
test().catch(e=>{console.error(e);process.exitCode=1})

const fs=require('fs'),assert=require('assert/strict');
const {fixture,flush}=require('./startup-loading116.cjs');
function computed(f,p=f.p){for(const [key,get] of Object.entries(f.env.root.computed))Object.defineProperty(p,key,{get});return p}
async function advance(f,ms){
 const target=(f.now||0)+ms;
 for(let limit=0;limit<300;limit++){
  const next=[...f.timers.entries()].filter(([,t])=>t.due<=target).sort((a,b)=>a[1].due-b[1].due||a[0]-b[0])[0];
  if(!next)break;
  f.now=next[1].due;f.timers.delete(next[0]);next[1].fn();await flush();
 }
 f.now=target;
}
function screenTimers(f){return Object.keys(f.p._jobs||{}).filter(k=>k.startsWith('startupScreen')&&f.timers.has(f.p._jobs[k]))}
(async()=>{
 const f=fixture({screenManual:true});computed(f);assert.equal(f.p.startupScreen,true);assert.equal(f.p.ready,false);assert.equal(f.p.startupScreenStyle.opacity,1);assert.equal(f.p.startupVersion,'Ver__VERSION__ / '+fs.readFileSync('view/core.js','utf8').match(/const RELEASE = '([^']+)'/)[1].split('-').map(Number).join('.'));
 const work=f.mount();await flush();assert.equal(f.p.ready,false);assert.equal(f.p.modal,'wait');assert.equal(f.p.available(),false);assert.equal(f.p.startupPhase,'warmup');const count=f.shells.length;
 assert(!f.trace.includes('monitor')&&!f.trace.includes('sleep'),'heavy reads not started before intro');
 await advance(f,159);assert.equal(f.p.startupLogo,false);assert.equal(f.p.startupCharsShown,0);assert.equal(f.shells.length,count);
 await advance(f,1);assert.equal(f.p.startupPhase,'enter');
 await advance(f,1200);assert.equal(f.p.startupCharsShown,14);assert.equal(f.p.startupLogo,true);assert.equal(f.p.startupPhase,'enter');assert.equal(f.p.available(),false);assert.equal(f.shells.length,count);assert(!f.trace.includes('monitor'));
 await advance(f,80);assert.equal(f.p.startupPhase,'exit');assert.equal(f.p.startupStatus,'马上就好');assert.equal(f.p.startupScreen,true);assert.equal(f.p.ready,true);assert.equal(f.p.fps,48);assert(f.trace.includes('monitor')&&f.trace.includes('sleep'));
 const settledShells=f.shells.length;
 await advance(f,359);assert.equal(f.p.available(),false);await advance(f,1);assert.equal(await work,true);assert.equal(f.p.startupScreen,false);assert.equal(f.p.available(),true);assert.equal(f.shells.length,settledShells);assert.equal(screenTimers(f).length,0);
 console.log('PASS short 160ms settle; original 1280ms intro and 360ms exit unchanged; heavy reads excluded during entrance');
 for(const [w,h,stacked] of [[936,280,false],[960,266,false],[800,254,false],[568,1210,true],[720,1328,true],[240,240,true],[480,480,true],[540,1168,true],[412,915,true],[1000,300,false],[1366,1024,false],[1920,1080,false]]){
  f.p.sw=w;f.p.sh=h;const g=f.p.startupGeometry;
  assert.equal(g.stacked,stacked,`${w}x${h} orientation`);assert(g.left>=0&&g.top>=32);assert(g.left+g.bodyW<=w+1);assert(g.top+g.bodyH<=h+1,`${w}x${h} bottom`);
  assert(4*56*g.s<=g.main);assert(10*15*g.s<=g.main);assert(parseInt(f.p.startupStatusStyle.fontSize)>=10);assert.equal(f.p.startupScreenStyle.width,w+'px');assert.equal(f.p.startupScreenStyle.height,h+'px');
 }
 f.p.stage='74.9%';assert.equal(f.p.startupStatus,'正在读取数据');f.p.stage='75%';assert.equal(f.p.startupStatus,'马上就好');
 console.log('PASS 12-size geometry matrix: horizontal pen screens, vertical phones and compressed 240 square; exact 75% status threshold');
 let release;const waiting=fixture({screenManual:true,shell:()=>new Promise(r=>release=r)});computed(waiting);const pending=waiting.mount();await flush();waiting.p.onHide();assert.equal(screenTimers(waiting).length,0);assert.equal(waiting.p._startupProgressTimer,null);waiting.p.onShow();assert.equal(waiting.p.startupCharsShown,14);assert.equal(screenTimers(waiting).length,0);waiting.deadline();assert.equal(await pending,false);assert.equal(waiting.p.startupScreen,false);assert.equal(waiting.p.modal,'startupFailed');release('');await flush();assert.equal(waiting.p.available(),false);
 console.log('PASS hide cancels overlay timers; same-instance return skips intro; read deadline still displays original failure');
 const back=fixture({screenManual:true});const hiddenWork=back.mount();await flush();back.p.onHide();assert.equal(screenTimers(back).length,0);assert.equal(back.p.startupScreen,true);back.p.onShow();await flush();assert.equal(back.p.startupPhase,'exit');await advance(back,360);assert.equal(await hiddenWork,true);assert.equal(back.p.startupScreen,false);back.p.onHide();back.p.onShow();assert.equal(back.p.startupScreen,false);
 const gone=fixture({screenManual:true});const goneWork=gone.mount();await flush();gone.p.onUnload();assert.equal(await goneWork,false);assert.equal(screenTimers(gone).length,0);assert.equal(gone.p._startupScreenFinish,null);assert.equal(gone.p.startupScreen,false);
 const fresh=fixture({screenManual:true});assert.equal(fresh.p.startupCharsShown,0);assert.equal(fresh.p.startupScreen,true);
 console.log('PASS ready-during-hide exits on return without replay; unloading during UI wait settles false and clears timers; fresh instance replays');
 const html=fs.readFileSync('view/template.html','utf8'),css=fs.readFileSync('src/pages/index/index.less','utf8');
 assert(html.includes('v-if="!startupScreen && modal'));assert(html.includes(':src="aboutIcon"'));assert(html.includes('class="startupScreen"'));assert(html.includes('v-if="startupScreen" class="startupShield" :style="pageStyle"'));assert(html.includes('@touchmove.stop="noop"'));assert(css.includes('.startupShield {position:fixed;left:0px;top:0px;overflow:hidden;}'));
 const startupCss=css.slice(css.indexOf('.startupScreen'));
 assert(startupCss.includes('background-color:#ffffff'));assert(!/backdrop-filter|\bfilter\s*:|@keyframes/.test(startupCss));assert(!/setInterval|requestAnimationFrame/.test(fs.readFileSync('view/page.js','utf8').split('beginStartupScreen(){')[1].split('enhancementFeatureStyle')[0]));
 console.log('PASS template keeps original wait internal state, opaque final layer, reused icon and native-only animation styles');
})().catch(e=>{console.error(e);process.exitCode=1});

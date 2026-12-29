const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source=fs.readFileSync('view/awake.js','utf8');
const tick=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
function fixture({before='0',hook=true}={}){
 const f={selected:before,hook,nativeUser:false,attempts:0,calls:[],writes:[],hooks:[],timers:[],messages:[],events:[],loads:0};
 f.page={dir:'/fixture',session:1,visible:true,info(...a){f.messages.push(a)},event(...a){f.events.push(a)}};
 const env={console,setTimeout:fn=>{f.timers.push(fn);return f.timers.length},clearTimeout,quote:s=>s,
  load:async(d,k)=>{if(k!=='sleep_mode')return '';f.loads++;const current=f.selected;if(f.onLoad)await f.onLoad(f.loads,current);return current},
  save:async(d,k,v)=>{assert.equal(k,'sleep_mode');f.writes.push(v);f.selected=v;if(f.onSave)await f.onSave(v);return true},
  native:async a=>{f.calls.push(a);if(a==='user-on'){f.attempts++;const result=f.onNative?await f.onNative(f.attempts):{ok:false,protected:false,reason:'stock-sleep-already-running'};if(result.ok&&result.protected)f.nativeUser=true;return result}if(a==='user-off')f.nativeUser=false;return {ok:true,user:f.nativeUser,protected:f.nativeUser,profile:'idle-capability'}},
  boot:async on=>{f.hooks.push(on);f.hook=on;return true}};
 vm.runInNewContext(source+'\nprepareAwake=async()=>true;awakeRun=async(d,a)=>native(a);syncAwakeBoot=async(d,on)=>boot(on);readSleepState=async()=>{};this.update=updateSleepState;this.resetting=_awakeResetting;',env);
 f.update=(p=f.page,next=true)=>env.update(p,next);f.resetting=env.resetting;
 f.release=async()=>{assert(f.timers.length,'expected retry timer');f.timers.shift()();await tick()};
 return f;
}
let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS',name)}
(async()=>{
 for(const [name,change] of [['hide',p=>{p.visible=false}],['unload',p=>{p.dead=true}],['session',p=>{p.session++}]])for(const hook of [false,true]){
  await check(name+' cancellation restores uncommitted flag and preserves hook='+hook,async()=>{
   const f=fixture({hook}),pending=f.update();await tick();assert.equal(f.selected,'1');change(f.page);await f.release();assert.equal(await pending,false);assert.equal(f.selected,'0');assert.equal(f.nativeUser,false);assert.equal(f.attempts,1);assert.deepEqual(f.hooks,[]);assert.equal(f.hook,hook);assert.deepEqual(f.writes,['1','0']);assert.equal(f.events.length,0);assert.equal(f.messages.length,0);
  });
 }
 await check('cancel during successful persistent save performs no native acquisition',async()=>{
  const f=fixture();f.onSave=async v=>{if(v==='1')f.page.visible=false};assert.equal(await f.update(),false);assert.equal(f.selected,'0');assert.deepEqual(f.calls,[]);assert.deepEqual(f.hooks,[]);
 });
 await check('cancel while initial native failure is pending stops before timer',async()=>{
  const f=fixture();f.onNative=async()=>{f.page.dead=true;return {ok:false,protected:false,reason:'stock-sleep-already-running'}};assert.equal(await f.update(),false);assert.equal(f.selected,'0');assert.equal(f.attempts,1);assert.equal(f.timers.length,0);
 });
 await check('cancel while retry setting read is pending is rechecked before user-on',async()=>{
  const f=fixture();f.onLoad=async n=>{if(n===2)f.page.session++};const pending=f.update();await tick();await f.release();assert.equal(await pending,false);assert.equal(f.selected,'0');assert.equal(f.attempts,1);assert.deepEqual(f.hooks,[]);
 });
 await check('before=1 cancellation retains earlier saved intent and existing hook',async()=>{
  const f=fixture({before:'1',hook:true}),pending=f.update();await tick();f.page.visible=false;await f.release();assert.equal(await pending,false);assert.equal(f.selected,'1');assert.equal(f.hook,true);assert.equal(f.attempts,1);assert.deepEqual(f.hooks,[]);
 });
 await check('reset version revokes rollback ownership without restoring reset setting',async()=>{
  const f=fixture(),pending=f.update();await tick();f.page.resetBlocked=true;f.page._sleepVersion++;f.selected='';f.hook=false;await f.release();assert.equal(await pending,false);assert.equal(f.selected,'');assert.equal(f.hook,false);assert.deepEqual(f.writes,['1']);assert.equal(f.attempts,1);
 });
 await check('reset lock alone revokes rollback even before version update',async()=>{
  const f=fixture(),pending=f.update();await tick();f.resetting.add(f.page.dir);f.selected='0';await f.release();assert.equal(await pending,false);assert.equal(f.selected,'0');assert.deepEqual(f.writes,['1']);assert.equal(f.attempts,1);
 });
 await check('reset during rollback read is rechecked before saved write',async()=>{
  const f=fixture();f.onLoad=async n=>{if(n===2){f.page.resetBlocked=true;f.page._sleepVersion++;f.selected='';f.hook=false}};const pending=f.update();await tick();f.page.dead=true;await f.release();assert.equal(await pending,false);assert.equal(f.selected,'');assert.deepEqual(f.writes,['1']);assert.equal(f.attempts,1);
 });
 await check('external saved selection change is preserved without native retry',async()=>{
  const f=fixture(),pending=f.update();await tick();f.selected='0';await f.release();assert.equal(await pending,false);assert.equal(f.selected,'0');assert.deepEqual(f.writes,['1']);assert.equal(f.attempts,1);
 });
 await check('newer opposite operation owns saved value native state and hook',async()=>{
  const f=fixture(),old=f.update();await tick();assert.equal(await f.update(f.page,false),true);await f.release();assert.equal(await old,false);assert.equal(f.selected,'0');assert.equal(f.nativeUser,false);assert.deepEqual(f.hooks,[false]);assert.deepEqual(f.writes,['1','0']);assert.equal(f.attempts,1);
 });
 await check('newer same-value operation commits without old cancellation rollback',async()=>{
  const f=fixture(),old=f.update();await tick();f.onNative=async()=>({ok:true,protected:true});assert.equal(await f.update(),true);f.page.visible=false;await f.release();assert.equal(await old,false);assert.equal(f.selected,'1');assert.equal(f.nativeUser,true);assert.equal(f.hook,true);assert.deepEqual(f.hooks,[true]);assert.deepEqual(f.writes,['1','1']);assert.equal(f.attempts,2);
 });
 await check('different page object same directory revokes older owner',async()=>{
  const f=fixture(),old=f.update();await tick();const newer={...f.page,session:2};assert.equal(await f.update(newer,false),true);await f.release();assert.equal(await old,false);assert.equal(f.selected,'0');assert.deepEqual(f.hooks,[false]);assert.equal(f.attempts,1);
 });
 await check('newer operation during rollback read prevents old write',async()=>{
  const f=fixture();let newer;f.onLoad=async n=>{if(n===2){f.onLoad=null;newer=f.update({...f.page,visible:true,dead:false,session:2},false);await newer}};const old=f.update();await tick();f.page.dead=true;await f.release();assert.equal(await old,false);assert.equal(await newer,true);assert.equal(f.selected,'0');assert.deepEqual(f.writes,['1','0']);assert.deepEqual(f.hooks,[false]);assert.equal(f.attempts,1);
 });
 await check('confirmed acquisition completes boot commit on hide without false failure',async()=>{
  const f=fixture({hook:false});f.onNative=async()=>{f.page.visible=false;return {ok:true,protected:true}};assert.equal(await f.update(),true);assert.equal(f.selected,'1');assert.equal(f.nativeUser,true);assert.equal(f.hook,true);assert.deepEqual(f.hooks,[true]);assert.equal(f.events.length,0);
 });
 await check('normal two retries still commit one matching saved flag and hook',async()=>{
  const f=fixture({hook:false});f.onNative=async n=>n<3?{ok:false,protected:false,reason:'stock-sleep-already-running'}:{ok:true,protected:true};const p=f.update();await tick();await f.release();await f.release();assert.equal(await p,true);assert.equal(f.attempts,3);assert.equal(f.selected,'1');assert.equal(f.hook,true);assert.deepEqual(f.hooks,[true]);assert.equal(f.events.length,1);
 });
 console.log(JSON.stringify({passed,failed:0}));
})().catch(e=>{console.error(e);process.exitCode=1});

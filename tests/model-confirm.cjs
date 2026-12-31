const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const code=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.app=');
function harness(){
 const calls={shell:[],load:0,probe:0,set:[],startup:[]};let fps=30;
 const env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',clock:88888,Date:{now:()=>env.clock},writes:[],aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',clearTimeout,clearInterval,setTimeout,console,
  require(name){
   if(name==='bridge')return {Shell:{execAsync:async cmd=>{calls.shell.push(cmd);return {output:cmd.includes('/setRenderConfig')?'{"ret":0}':cmd.includes('get_pcba_version')?'Cherry-3566_V0':''}}}};
   assert.equal(name,'fpsctl_rates117');calls.load++;
   return {probe(){calls.probe++;return JSON.stringify({ok:true,fps})},setFps(f){calls.set.push(f);fps=f;return JSON.stringify({ok:true,fps})}};
  }
 };
 vm.runInNewContext(code+`\nthis.route=modelClass;this.detect=detectModel;this.initialize=initNativeSafety;this.safety=nativeSafety;this.setLevel=setLevel;save=async (d,k,v)=>{writes.push([k,v]);return true}`,env);
 vm.runInNewContext('setStartup=async (...args)=>{startupCalls.push(args);return true}',Object.assign(env,{startupCalls:calls.startup}));
 function page(autoClass='A'){
  const p=Object.assign(env.app.data(),env.app.methods,{ready:true,startupScreen:false,_jobs:{},autoClass,dir:'mock',
   readStartup:async()=>{p.persistent=false},later:(name,fn)=>{if(name==='modelTimer')p.tick=fn}});
  for(const [k,get] of Object.entries(env.app.computed))Object.defineProperty(p,k,{get});
  return p;
 }
 return {env,calls,page};
}
async function legacy(){
 const {env,calls,page}=harness();await env.initialize('RK3562_Y02_V0');assert.equal(env.safety().blocked,false);
 const p=page();p.persistent=true;p.chooseModel();await p.setModel('C');assert.equal(p.modal,'modelRisk');assert.equal(p.riskLeft,5);
 for(const ms of [0,1000,2000,3000,4000,4999]){
  env.clock=88888+ms;p.tick();assert.equal(p.riskLeft,Math.ceil((5000-ms)/1000));await p.confirmModel();
  assert.equal(calls.startup.length,0);assert.equal(env.writes.length,0);assert.equal(env.route(p),'A');assert.equal(env.safety().override,false);
 }
 p.cancelModelWarning();env.clock+=6000;await p.confirmModel();assert.equal(env.writes.length,0);assert.equal(p.modal,'model');
 await p.setModel('B');p.onHide();p.onShow();env.clock+=6000;await p.confirmModel();assert.equal(env.writes.length,0);assert.equal(calls.startup.length,0);
 await p.setModel('B');assert.equal(p.riskLeft,5);env.clock+=5000;p.tick();assert.equal(p.riskLeft,0);
 await Promise.all([p.confirmModel(),p.confirmModel()]);assert.equal(calls.startup.length,1);assert.equal(calls.startup[0][1],false);
 assert.deepEqual(env.writes.map(x=>Array.from(x)),[['model_mode','B'],['model_route_v110','B']]);assert.equal(env.route(p),'B');assert.equal(env.safety().override,true);
 const q=page();q.applyModel(env.writes[0][1]);assert.equal(env.route(q),'B');q.chooseModel();await q.setModel('auto');
 assert.equal(env.route(q),'A');assert.equal(env.safety().override,false);q.chooseModel();await q.setModel('A');assert.equal(q.modal,'');
 console.log('PASS legacy mismatch 0-4999ms blocked, 5000ms once, cancel/hide unchanged, saved B, auto/match direct');
}
async function forced(mode){
 const {env,calls,page}=harness();await env.initialize('Cherry-3566_V0');const p=page('D');p.applyModel('D');
 p.chooseModel();await p.setModel(mode);assert.equal(p.modal,'modelRisk');const start=env.clock;
 for(const ms of [0,1000,4000,4999]){
  env.clock=start+ms;p.tick();await p.confirmModel();assert.equal(env.route(p),'D');assert.equal(env.safety().blocked,true);
  assert.equal(env.safety().override,false);assert.equal(await env.setLevel(50,mode),false);
  assert.equal(env.writes.length,0);assert.equal(calls.shell.length,0);assert.equal(calls.load,0);assert.equal(calls.probe,0);
 }
 // A stale displayed countdown must not bypass the actual wall-clock deadline.
 p.riskLeft=0;await p.confirmModel();assert.equal(env.route(p),'D');assert.equal(env.writes.length,0);
 env.clock=start+5000;p.tick();await Promise.all([p.confirmModel(),p.confirmModel()]);
 assert.equal(env.route(p),mode);assert.equal(env.safety().override,true);assert.equal(env.safety().blocked,false);
 assert.deepEqual(env.writes.map(x=>Array.from(x)),[['model_mode',mode],['model_route_v110',mode]]);
 assert.equal(calls.shell.length,0);assert.equal(calls.load,0);assert.equal(calls.probe,0,'confirmation itself must not load/probe');
 assert.equal(await p.apply(50),true);
 if(mode==='A'){
  assert.equal(calls.load,0);assert.equal(calls.probe,0);assert.deepEqual(calls.set,[]);
  const socket=calls.shell.filter(c=>c.includes('/setRenderConfig'));assert.equal(socket.length,1);assert.match(socket[0],/--unix-socket \/var\/run\/miniapp-dbg\.socket/);
 }else{
  assert.equal(calls.load,1);assert.equal(calls.probe,2);assert.deepEqual(calls.set,[50]);
  assert.equal(calls.shell.some(c=>c.includes('/setRenderConfig')),false);
 }
 p.chooseModel();await p.setModel('auto');assert.equal(env.route(p),'D');assert.equal(env.safety().blocked,true);assert.equal(env.safety().override,false);
 console.log(`PASS D forced ${mode}: no access through 4999ms, exact 5000ms authorizes once, normal ${mode==='A'?'socket':'native'} route, auto revokes`);
}
async function confirmedHold(){
 for(const mode of ['A','B','C']){
  const {env,calls,page}=harness();await env.initialize('Cherry-3566_V0');const p=page('D');p.applyModel('D');
  p.chooseModel();await p.setModel(mode);env.clock+=5000;p.tick();await p.confirmModel();
  await p.togglePersist();
  assert.equal(calls.startup.length,1,`confirmed ${mode} must reach normal startup route without a second forced-class gate; actual: ${p.title}: ${p.message}`);
  assert.equal(calls.startup[0][1],true);assert.equal(calls.startup[0][3],mode);
 }
 console.log('PASS confirmed A/B/C hold reaches the normal startup implementation without an extra forced-class gate');
}
async function cancelled(){
 for(const cancel of ['cancelModelWarning','onHide','onUnload']){
  const {env,calls,page}=harness();await env.initialize('Cherry-3566_V0');const p=page('D');p.applyModel('D');
  p.chooseModel();await p.setModel('C');p[cancel]();env.clock+=6000;
  if(cancel==='onHide')p.onShow();await p.confirmModel();
  assert.equal(env.route(p),'D');assert.equal(env.safety().blocked,true);assert.equal(env.safety().override,false);
  assert.equal(env.writes.length,0);assert.equal(calls.load,0);assert.equal(calls.shell.length,0);assert.equal(calls.startup.length,0);
 }
 console.log('PASS D cancel/hide/unload never grants override or persists a forced route');
}
async function test(){
 await legacy();for(const mode of ['A','B','C'])await forced(mode);await cancelled();
 const {env}=harness();
 for(const [b,v] of Object.entries({RK3562_Y02_V0:'A','RK3562_Y02-1_V0':'A',RK3562_Y07_V0:'A',RK3562_Melon_V0:'B',RK3562_Olive_V0:'B',Almond_V0:'C','Cherry-3566_V0':'D',RK3566_Cherry_V0:'D',X3S:'D'}))assert.equal(env.detect(b,''),v);
 assert.equal(env.detect('RK3566_Unknown_V0','Youdao Cherry Board'),'D');
 console.log('PASS A/B/P5 aliases preserved; Cherry/X3S and device-tree Cherry map to D');
 await confirmedHold();
}
test().catch(e=>{console.error(e);process.exitCode=1});

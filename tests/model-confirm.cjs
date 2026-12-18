const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const code=['core','startup','page','actions','network','lifecycle'].map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace('export default','this.app=');
const env={clock:88888,Date:{now:()=>env.clock},writes:[],disabled:0,aboutIconImg:'',clearTimeout,clearInterval,setTimeout,console};
vm.runInNewContext(code+`\nthis.route=modelClass;this.detect=detectModel;save=async (d,k,v)=>{writes.push([k,v]);return true};setStartup=async()=>{globalThis.disabled++;return true}`,env);
function page(){const p=Object.assign(env.app.data(),env.app.methods,{ready:true,_jobs:{},autoClass:'A',dir:'mock',readStartup:async()=>{p.persistent=false},later:(name,fn)=>{if(name==='modelTimer')p.tick=fn}});return p}
async function test(){
 const p=page();p.persistent=true;p.chooseModel();await p.setModel('C');assert.equal(p.modal,'modelRisk');assert.equal(p.riskLeft,5);
 for(const ms of [0,1000,2000,3000,4000,4999]){env.clock=88888+ms;p.tick();assert.equal(p.riskLeft,Math.ceil((5000-ms)/1000));await p.confirmModel();assert.equal(env.disabled,0);assert.equal(env.writes.length,0);assert.equal(env.route(p),'A')}
 p.cancelModelWarning();env.clock+=6000;await p.confirmModel();assert.equal(env.writes.length,0);assert.equal(p.modal,'model');
 await p.setModel('B');p.onHide();p.onShow();env.clock+=6000;await p.confirmModel();assert.equal(env.writes.length,0);assert.equal(env.disabled,0);
 await p.setModel('B');assert.equal(p.riskLeft,5);env.clock+=5000;p.tick();assert.equal(p.riskLeft,0);await Promise.all([p.confirmModel(),p.confirmModel()]);assert.equal(env.disabled,1);assert.equal(env.writes.length,1);assert.equal(env.route(p),'B');assert.equal(env.writes[0].join('/'),'model_mode/B');
 const q=page();q.applyModel(env.writes[0][1]);assert.equal(env.route(q),'B');q.chooseModel();await q.setModel('auto');assert.equal(env.route(q),'A');q.chooseModel();await q.setModel('A');assert.equal(q.modal,'');
 for(const [b,v] of Object.entries({RK3562_Y02_V0:'A','RK3562_Y02-1_V0':'A',RK3562_Y07_V0:'A',RK3562_Melon_V0:'B',RK3562_Olive_V0:'B',Almond_V0:'C','Cherry-3566_V0':'C'}))assert.equal(env.detect(b,''),v)
 console.log('PASS mismatch 0-4999ms blocked, 5000ms once, cancel/hide unchanged, manual B over A persisted, auto/match direct, 7 board aliases');
}
test().catch(e=>{console.error(e);process.exitCode=1})

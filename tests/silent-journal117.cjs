const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const files=['core','journal','assist','internal-debug','startup','speaker','awake','pen-tip','touch-gain','reset','desktop','page','actions','network','lifecycle'];
const code=files.map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
const env={console,setTimeout,clearTimeout,setInterval,clearInterval,require(){throw Error('no real module')}};
for(const [,n] of fs.readFileSync('view/core.js','utf8').matchAll(/^import (\w+) from .*\.png'/gm))env[n]='';
vm.runInNewContext(code+`\nthis.clean=journalClean;this.fixture={};
speakerPrepare=async()=>fixture.prepared;speakerRun=async(d,a)=>{fixture.calls.push(a);return fixture.result};save=async(d,k,v)=>{fixture.saved.push([k,v]);return fixture.saveOk};load=async()=>'';
`,env);
const rows=[],flushes=[];env.journalFor=()=>({flush:async()=>{flushes.push(1)}});
function make(){rows.length=0;flushes.length=0;Object.assign(env.fixture,{prepared:true,result:{ok:true,route:'blocked'},calls:[],saved:[],saveOk:true});const p=Object.assign(env.root.data(),env.root.methods,{startupScreen:false,ready:true,silentSeen:true,silentAvailable:true,dir:'/userdata/miniapp/data/mini_app/pkg/8001910000000099/data',_jobs:{},readStartup:async()=>{},event(n,d){rows.push({n,d})},run:async(_,f)=>f(),readSilent:async()=>{}});return p}
(async()=>{
 let p=make();await p.toggleSilent();assert.deepEqual(rows.map(x=>x.n),['silent.attempt','silent.result','silent.result','setting.change']);assert.equal(rows[0].d.enabled,true);assert.equal(rows[1].d.route,'blocked');assert.equal(rows[1].d.stage,'apply');assert.equal(rows[2].d.stage,'save');assert.equal(flushes.length,3);assert.deepEqual(env.fixture.calls,['disable']);
 p=make();env.fixture.result={ok:false,error:'route'};await p.toggleSilent();assert.deepEqual(rows.map(x=>x.n),['silent.attempt','silent.result']);assert.equal(rows[1].d.ok,false);assert.equal(rows[1].d.reason,'route');assert(!env.fixture.saved.length);assert.equal(flushes.length,2);
 p=make();env.fixture.prepared=false;await p.toggleSilent();assert.equal(rows[1].d.reason,'prepare_failed');assert.equal(env.fixture.calls.length,0);
 p=make();env.fixture.saveOk=false;await p.toggleSilent();assert.equal(rows[2].d.reason,'save_failed');assert.equal(rows[2].d.ok,false);
 p=make();p.readSilent=env.root.methods.readSilent;env.speakerControl=()=>({});env.fixture.result={ok:true,route:'blocked'};await p.readSilent();await p.readSilent();assert.equal(rows.filter(x=>x.n==='silent.observation').length,1);env.fixture.result={ok:true,route:'interrupted'};await p.readSilent();assert.equal(rows.filter(x=>x.n==='silent.observation').length,2);
 const clean=env.clean('silent.result',{enabled:true,ok:false,stage:'apply',route:'interrupted',reason:'route',token:'PRIVATE',cmd:'SECRET'});assert.deepEqual(JSON.parse(JSON.stringify(clean)),{enabled:true,ok:false,stage:'apply',route:'interrupted',reason:'route'});assert(!JSON.stringify(env.clean('silent.result',{reason:'SECRET private device',route:'token=SECRET'})).includes('SECRET'));
 console.log('PASS automatic silent attempt/control/save/state-change records flush without upload; failures retained; duplicate status suppressed; privacy enums; no device or audio access')
})().catch(e=>{console.error(e);process.exitCode=1});

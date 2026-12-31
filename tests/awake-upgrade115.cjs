const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),cp=require('child_process');
const code=fs.readFileSync('view/awake.js','utf8');
async function scenario(selected,state,fail=false){
 const calls=[],writes=[],records={sleep_mode:selected,sleep_seen:'1',sleep_key_verified:'manual',target_fps:'50',silent_mode:'1',pen_tip_mode:'1',layout_mode:'portrait',model_mode:'auto'};
 const original=JSON.stringify(records),page={dir:'/userdata/miniapp/data/mini_app/pkg/8001910000000099/data',event(){},info(){},dead:false};
 const env={console,load:async(d,k)=>records[k]||'',record:a=>calls.push(a),result:()=>state,bootRecord:on=>writes.push(on)};
 vm.runInNewContext(code+`\nprepareAwake=async()=>true;awakeRun=async(d,a)=>{record(a);return a==='status'?result():${fail?'{ok:false,protected:false,reason:"foreign-mount",profile:"Almond_V0"}':`({...result(),ok:true,user:a==='user-on'?true:a==='user-off'?false:result().user,protected:a==='user-off'?!!result().assist:true})`}};syncAwakeBoot=async(d,on)=>{bootRecord(on);return true};this.read=readSleepState;`,env)
 await env.read(page);assert.equal(JSON.stringify(records),original,'never rewrites saved FPS/audio/pen/layout/verification during startup');return {calls,writes,page,env,records}
}
(async()=>{
 let s=await scenario('1',{ok:true,user:true,protected:true,profile:'Almond_V0'});assert.deepEqual(s.calls,['status','maintain']);assert.deepEqual(s.writes,[true]);assert(s.page.sleepEnabled);await s.env.read(s.page);assert.deepEqual(s.calls,['status','maintain','status']);
 s=await scenario('1',{ok:true,user:false,protected:false,profile:'Almond_V0'});assert.deepEqual(s.calls,['status','user-on']);assert(s.page.sleepEnabled);
 s=await scenario('0',{ok:true,user:true,protected:true,profile:'Almond_V0'});assert.deepEqual(s.calls,['status','user-off','probe']);assert(!s.page.sleepEnabled);assert.deepEqual(s.writes,[]);
 s=await scenario('0',{ok:true,user:false,assist:true,protected:true,profile:'Almond_V0'});assert.deepEqual(s.calls,['status','maintain']);assert(!s.page.sleepEnabled);assert.equal(s.page.sleepNativeStatus.assist,true);
 s=await scenario('0',{ok:true,user:false,protected:false,profile:'Almond_V0'});assert.deepEqual(s.calls,['status','probe']);
 s=await scenario('1',{ok:true,user:true,protected:false,profile:'Almond_V0'},true);assert.equal(s.page.sleepAvailable,false);assert.notEqual(s.page._awakeMigrationChecked,true);assert.deepEqual(s.writes,[]);
 s=await scenario('1',{ok:true,user:true,protected:true,profile:'Almond_V0'});s.page.resetBlocked=true;let before=s.calls.length;await s.env.read(s.page);assert.equal(s.calls.length,before)
 console.log('PASS old startup preserves FPS/audio/pen/layout/read flags; migrates running user/assist; saved off wins over stale intent; saved on recovers; reset/failure never claim restored')
 // Real resource deployment: package helpers are mode0644 after extraction.
 const t=fs.mkdtempSync('/tmp/awake-upgrade-'),base='/userdata/miniapp/data/mini_app/pkg/8001910000000099',dir=base+'/data';fs.mkdirSync(t+base+'/a/assets',{recursive:true});fs.mkdirSync(t+dir,{recursive:true});fs.writeFileSync(t+base+'/a/assets/awake-helper','new-helper',{mode:0o644});
 const e={quote:s=>"'"+s+"'",$workspace:base+'/a',sh:async c=>{const r=cp.spawnSync('sh',['-c',c.replaceAll('/userdata/',t+'/userdata/')],{encoding:'utf8'});return r.stdout.trim()}};vm.runInNewContext(code+'\nthis.prepare=prepareAwake;',e)
 assert(await e.prepare(dir));assert.equal(fs.readFileSync(t+dir+'/assets/awake-helper','utf8'),'new-helper');assert(fs.statSync(t+dir+'/assets/awake-helper').mode&0o100);fs.chmodSync(t+dir+'/assets/awake-helper',0o600);assert(await e.prepare(dir));assert(fs.statSync(t+dir+'/assets/awake-helper').mode&0o100);fs.rmSync(t,{recursive:true,force:true});console.log('PASS real upgrade0644 packaged helper copied and made executable; same-content executable permission repaired without clearing data')
})().catch(e=>{console.error(e);process.exitCode=1});

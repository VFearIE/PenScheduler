const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const cp=require('child_process'),os=require('os'),path=require('path');
const source=fs.readFileSync('src/pages/touch_restore/touch_restore.vue','utf8').split('<script>')[1].split('</script>')[0].replace('export default','this.page=');
(async()=>{
 for(const scenario of ['normal','master-off','reset','stale-ticket','selected-off']){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'touch-boot-'));
  try{
   const dir=temp+'/data',bin=temp+'/bin',proc=temp+'/proc';let enables=0,commands=0;
   fs.mkdirSync(dir);fs.mkdirSync(bin);fs.mkdirSync(proc+'/321',{recursive:true});
   fs.writeFileSync(proc+'/321/stat','321 (miniapp) S '+Array(18).fill('0').join(' ')+' 456\n');
   for(const name of ['boot.sh','touch-boot.sh'])fs.writeFileSync(dir+'/'+name,'#!/bin/sh\nexit 0\n',{mode:0o700});
   fs.writeFileSync(dir+'/touch_gain_mode',scenario==='selected-off'?'0':'1');
   fs.writeFileSync(dir+'/touch_gain_factor','4.7');
   const ticket='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
   fs.writeFileSync(dir+'/touch.pending','321-456 '+ticket+'\n');
   if(scenario==='master-off')fs.chmodSync(dir+'/boot.sh',0o600);
   if(scenario==='reset')fs.writeFileSync(dir+'/reset.pending','1');
   fs.writeFileSync(bin+'/pidof','#!/bin/sh\necho 321\n',{mode:0o700});
   async function execute(cmd){
    commands++;
    if(scenario==='stale-ticket'&&commands===3)fs.writeFileSync(dir+'/touch.pending','321-456 bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee\n');
    const replaced=cmd.replaceAll('/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',dir).replaceAll('/proc/$p/stat',proc+'/$p/stat');
    const result=cp.spawnSync('sh',['-c',replaced],{encoding:'utf8',env:{...process.env,PATH:bin+':'+process.env.PATH}});
    return {output:result.stdout.trim()};
   }
   const env={$dataDir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',require(name){
    if(name==='touch_gain')return {setMultiplier(n){assert.equal(n,4.7);return '{"ok":true}'},enable(){enables++;return '{"ok":true,"enabled":true,"multiplier":4.7,"reason":"ready"}'}};
    return {Shell:{execAsync:execute}};
   }};
   vm.runInNewContext(source,env);await env.page.mounted.call({$page:{finish(){}}});
   if(scenario==='normal'){
    assert.equal(fs.readFileSync(dir+'/touch.resume','utf8'),ticket+' confirmed ready 4.7\n');assert.equal(enables,1);
   }else assert(!fs.existsSync(dir+'/touch.resume'));
   console.log('PASS real shell touch restore '+scenario+': persisted factor and atomic guarded receipt');
  }finally{fs.rmSync(temp,{recursive:true,force:true})}
 }
})().catch(error=>{console.error(error);process.exitCode=1});

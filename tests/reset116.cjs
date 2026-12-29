const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),cp=require('child_process'),os=require('os'),path=require('path');
const source=fs.readFileSync('view/reset.js','utf8');
(async()=>{
 const tmp=fs.mkdtempSync('/tmp/psreset116-');
 try{
  const env={quote:s=>"'"+s.replaceAll("'","'\\''")+"'",sh:async c=>{const p=cp.spawnSync('sh',['-c',c],{encoding:'utf8'});return p.stdout.trim()},console};
  vm.runInNewContext(source+'\nthis.clean=resetPowerKey;',env);
  const root=path.join(tmp,'power-key-check');fs.mkdirSync(root);
  const write=s=>fs.writeFileSync(path.join(root,'state'),s);
  const boot=fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim();
  const pid=process.pid;const stat=fs.readFileSync('/proc/'+pid+'/stat','utf8').replace(/^.*\) /,'').split(' ');const tick=stat[19];
  const receipt=(b,p,t,state='canceled')=>`PK1 ${'a'.repeat(32)} ${'b'.repeat(32)} ${b} 123 123 ${p} ${t} 1 2 ${state} user-cancelled\n`;
  write(receipt('00000000-0000-0000-0000-000000000000',pid,tick));assert.equal(await env.clean(tmp),true);assert(!fs.existsSync(path.join(root,'state')));
  write(receipt(boot,pid,tick));assert.equal(await env.clean(tmp),false);assert(fs.existsSync(path.join(root,'state')));
  write(receipt(boot,pid,String(BigInt(tick)+1n)));assert.equal(await env.clean(tmp),true);
  write('invalid\n');assert.equal(await env.clean(tmp),false);
  fs.unlinkSync(path.join(root,'state'));fs.symlinkSync('/tmp',path.join(root,'state'));assert.equal(await env.clean(tmp),false);fs.unlinkSync(path.join(root,'state'));
  assert.equal(await env.clean(tmp),true);
  console.log('PASS retired key receipt: old boot/reused PID safely cleared; live identity/malformed/symlink preserved; missing binary accepted');
  let runs=0,marker='RESET_PENDING';const env2={quote:env.quote,sh:async()=>marker,finish:p=>{runs++;p.resetBlocked=false;marker='RESET_CLEAR';return {ok:true}}};vm.runInNewContext(source+'\ncompleteReset=async p=>finish(p);this.recover=recoverPendingReset;',env2);
  const p={dir:tmp};assert.equal(await env2.recover(p),true);assert.equal(runs,1);assert.equal(await env2.recover(p),true);assert.equal(runs,1);
  console.log('PASS interrupted confirmed reset resumes once and clears only after completeReset succeeds');
  let failedRuns=0;const failed={quote:env.quote,sh:async()=> 'RESET_PENDING',fail:()=>{failedRuns++;return {ok:false,step:'resource-busy'}}};vm.runInNewContext(source+'\ncompleteReset=async()=>fail();this.recover=recoverPendingReset;',failed);const blocked={dir:tmp};assert.equal(await failed.recover(blocked),false);assert.equal(await failed.recover(blocked),false);assert.equal(failedRuns,1);assert.equal(blocked.resetBlocked,true);assert.equal(blocked.resetStep,'resource-busy');
  console.log('PASS real reset failure remains blocked with reason and never loops automatic retries');
  let prepared=0,actions=[];const retry={load:async()=>'',sh:async c=>c.includes('echo PRESENT')?'ABSENT':'RESIDUE',prepareAwake:async()=>{prepared++;return true},awakeRun:async(d,a)=>{actions.push(a);return {ok:true,user:false,assist:false,protected:false,reason:'released'}}};vm.runInNewContext(source+'\nthis.resetAwake=resetAwake;',retry);assert(await retry.resetAwake(tmp));assert.equal(prepared,1);assert.deepEqual(actions,['reset','status']);retry.prepareAwake=async()=>false;assert.equal(await retry.resetAwake(tmp),false);
  console.log('PASS reset retry restores missing helper before validating residue; failed preparation never clears pending state');
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});

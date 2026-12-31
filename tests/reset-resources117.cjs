const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),cp=require('child_process');
const source=fs.readFileSync('view/reset.js','utf8');
(async()=>{
 let prepared=0,calls=[],residue='RESIDUE';
 const e={quote:s=>"'"+s+"'",load:async()=> '1',sh:async c=>c.includes('speaker-control.sh')?'NO':residue,prepareSpeakerFiles:async()=>{prepared++;return true},speakerRun:async(d,a)=>{calls.push(a);return {ok:true,route:'ready'}}};
 vm.runInNewContext(source+'\nthis.audio=resetAudio;',e);
 assert(await e.audio('test'));assert.equal(prepared,1);assert.deepEqual(calls,['status','restore']);
 e.prepareSpeakerFiles=async()=>false;assert.equal(await e.audio('test'),false);assert.deepEqual(calls,['status','restore']);
 e.load=async()=>'';e.sh=async c=>c.includes('speaker-control.sh')?'YES':residue;e.speakerRun=async()=>({ok:false,error:'unsupported'});assert.equal(await e.audio('test'),false);residue='CLEAR';assert.equal(await e.audio('test'),true);e.load=async()=> '1';assert.equal(await e.audio('test'),false);
 console.log('PASS missing audio helper reconstructs under reset; unsupported audio succeeds only unselected with global residue check');
 const tmp=fs.mkdtempSync('/tmp/psreset117-'),power=tmp+'/power';fs.mkdirSync(power);let awakeRuns=0;
 const env={quote:s=>"'"+s+"'",load:async()=>'',sh:async c=>cp.spawnSync('sh',['-c',c],{encoding:'utf8'}).stdout.trim(),prepareAwake:async()=>false,awakeRun:async()=>{awakeRuns++;return {ok:true}}};
 vm.runInNewContext(source+'\nthis.awake=resetAwake;this.clean=resetCleanup;',env);
 try{
  assert(await env.awake(tmp));
  const status=boot=>`PSAW113 ${boot} 12 123 1 2 1 0 idle\n`;
  fs.writeFileSync(power+'/service.status',status('00000000-0000-0000-0000-000000000000'));assert(await env.awake(tmp));assert.equal(awakeRuns,0);
  fs.writeFileSync(power+'/cleanup.receipt','PSAW113 pending');assert.equal(await env.awake(tmp),false);fs.unlinkSync(power+'/cleanup.receipt');
  fs.writeFileSync(power+'/service.status',status(fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim()));assert.equal(await env.awake(tmp),false);
  fs.writeFileSync(power+'/service.status','malformed\n');assert.equal(await env.awake(tmp),false);
  fs.unlinkSync(power+'/service.status');fs.symlinkSync('/tmp/nonexistent-ps',power+'/cleanup.receipt');assert.equal(await env.awake(tmp),false);fs.unlinkSync(power+'/cleanup.receipt');
  fs.writeFileSync(tmp+'/gpu.baseline','BASELINE');fs.mkdirSync(tmp+'/assets');fs.symlinkSync('/tmp/nonexistent-ps',tmp+'/assets/speaker-route');assert.equal(await env.clean(tmp),false);assert.equal(fs.readFileSync(tmp+'/gpu.baseline','utf8'),'BASELINE');
  console.log('PASS old-boot awake receipt requires absent intent/lease/cleanup; current/malformed/dangling residue is retained; cleanup preflight preserves baselines');
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
 const seen=[],hooks=[];const h={quote:s=>"'"+s+"'",HOOKS:['a','b'],load:async(d,f)=>f==='boot.sh'?'unknown':'',sh:async()=> 'YES',retireHelper:async()=>true,editHook:async(h,d,a,b,k)=>{hooks.push(h+':'+k);return !(h==='a'&&k==='boot')}};
 vm.runInNewContext(source+'\nresetRetireHelper=async(d,n)=>{seen.push(n);return true};this.helpers=resetStopHelpers;this.hooks=resetHooks;',Object.assign(h,{seen}));assert.equal((await h.helpers('test')).ok,false);assert.deepEqual(seen,['smooth']);assert.equal(await h.hooks('test'),false);assert.equal(hooks.length,8);
 console.log('PASS unknown boot helper does not prevent GPU helper retirement; failed hook edit does not prevent remaining owned hook edits');
 let cancelled=0;const a={quote:h.quote,load:async()=>'',sh:async c=>{if(c.includes('echo YES'))return 'YES';cancelled++;return 'ENDED'}};vm.runInNewContext(source+'\nresetInternalDebug=async()=>false;resetAssistResidue=async()=>true;this.assist=resetAssist;',a);assert.equal(await a.assist('test'),false);assert.equal(cancelled,1);
 let loaded=true;const touch={sh:async()=>loaded?'TOUCH_LOADED':'TOUCH_NOT_LOADED',disableTouchGain:()=>false};vm.runInNewContext(source+'\nthis.touch=resetTouchGain;',touch);assert.equal(await touch.touch('test'),false);loaded=false;assert.equal(await touch.touch('test'),true);touch.sh=async()=>'';assert.equal(await touch.touch('test'),false);console.log('PASS missing touch module accepted only when readable process maps prove no hook; loaded/unknown retains failure');
 console.log('PASS failed internal debug termination still cancels independent assist but prevents final cleanup');
})().catch(e=>{console.error(e);process.exitCode=1});

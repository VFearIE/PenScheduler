const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');let resolve,commands=[];const e={console,quote:s=>"'"+s+"'",sh:cmd=>{commands.push(cmd);return new Promise(r=>resolve=r)}};vm.runInNewContext(fs.readFileSync('view/awake.js','utf8')+'\nthis.refresh=refreshSleepStatus;',e);
const native={ok:true,protected:true,user:false,assist:true,profile:'RK3562_Y02-1_V0',reason:'protected'};
const page=()=>({dir:'/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data',visible:true,dead:false,busy:'',session:1,pendingFps:0,resetBlocked:false,sleepState:'已关闭',_sleepVersion:0});
(async()=>{
 let p=page(),pending=e.refresh(p);assert.equal(commands.length,1);assert(commands[0].includes(' status '));resolve(JSON.stringify(native));await pending;assert.equal(p.sleepNativeStatus.assist,true);assert.equal(p.sleepEnabled,false);assert.equal(p.sleepNativeStatus.protected,true);
 for(const field of ['hidden','epoch','busy','version','reset']){p=page();pending=e.refresh(p);if(field==='hidden')p.visible=false;if(field==='epoch')p.session++;if(field==='busy')p.busy='sleep';if(field==='version')p._sleepVersion++;if(field==='reset')p.resetBlocked=true;resolve(JSON.stringify(native));await pending;assert.equal(p.sleepNativeStatus,undefined,field);assert.equal(p._sleepPolling,false)}
 p=page();p.visible=false;let n=commands.length;await e.refresh(p);assert.equal(commands.length,n);
 console.log('PASS header status-only refresh handles assist owner, hidden/epoch/busy/version/reset stale results; no enable/prepare/diagnostic commands');
})().catch(x=>{console.error(x);process.exitCode=1});

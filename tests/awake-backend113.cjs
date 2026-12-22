const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const text=fs.readFileSync('view/awake.js','utf8');
const calls=[],records={},e={console,quote:s=>"'"+s+"'",$workspace:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/a',sh:async c=>{calls.push(c);return 'READY'},save:async(d,k,v)=>{records[k]=v;return true},load:async(d,k)=>records[k]||'',startup:async()=>({hook:'/userdisk/skip_re/skip_login.sh'}),HOOKS:['/userdisk/skip_re/skip_login.sh'],editHook:async()=>true};
vm.runInNewContext(text+'\nthis.api={parseAwake,readSleepState,updateSleepState,awakeBootText};this.override=(key,fn)=>{if(key===\'run\')awakeRun=fn;if(key===\'prepare\')prepareAwake=fn;if(key===\'boot\')syncAwakeBoot=fn};',e);
const page={dir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',resetBlocked:false,event(){},info(t,m){this.failure=t+':'+m}};
(async()=>{
 for(const raw of ['', '{}','Error code:1','{"ok":true}'])assert.equal(e.api.parseAwake(raw).ok,false);
 assert.equal(e.api.parseAwake('{"ok":true,"protected":true,"user":true,"assist":false,"profile":"RK3562_Y02_V0"}').protected,true);
 e.override('prepare',async()=>true);e.override('boot',async()=>true);
 const actions=[];e.override('run',async(d,a)=>{actions.push(a);return {ok:true,protected:a==='user-on',user:a==='user-on',profile:'RK3562_Y02_V0'}});
 assert(await e.api.updateSleepState(page,true));assert.equal(records.sleep_mode,'1');assert.equal(page.sleepEnabled,true);assert.deepEqual(actions,['user-on']);
 assert(await e.api.updateSleepState(page,false));assert.equal(records.sleep_mode,'0');assert.equal(page.sleepEnabled,false);
 e.override('run',async()=>({ok:false,reason:'unreviewed-stock-profile'}));assert.equal(await e.api.updateSleepState(page,true),false);assert.equal(records.sleep_mode,'0');assert.match(page.failure,/系统休眠/);
 e.override('run',async()=>({ok:true,protected:false,user:true,assist:false,profile:'RK3562_Y02_V0'}));await e.api.readSleepState(page);assert.equal(page.sleepEnabled,false);assert.equal(page.sleepState,'待恢复');
 page.resetBlocked=true;const before=calls.length;await e.api.readSleepState(page);assert.equal(calls.length,before);assert.equal(page.sleepState,'待还原');
 const boot=e.api.awakeBootText(page.dir);assert.match(boot,/reset.pending/);assert.match(boot,/sleep_mode/);assert.match(boot,/awake-helper user-on/);assert.doesNotMatch(boot,/mp3playing|freq_adj|poweroff|reboot/);
 console.log('PASS awake backend: strict response, enabled=OEM sleep disabled, persisted selection, disable, failed guard rollback, protected readback, partial-reset no action, independent boot gate');
})().catch(err=>{console.error(err);process.exitCode=1});

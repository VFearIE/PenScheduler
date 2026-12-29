const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const read=f=>fs.readFileSync(f,'utf8');let now=1000;const jobs={},records={},calls=[];
const parts=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'];
const code=parts.map(n=>read('view/'+n+'.js')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
const env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',console,Date:{now:()=>now},setTimeout,clearTimeout,setInterval,clearInterval,aboutIconImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',speakerMutedImg:'',require:()=>{throw Error('unexpected native load')}};
vm.runInNewContext(code+'\nthis.parse=speakerParse;save=async(d,k,v)=>{records[k]=v;return true};load=async(d,k)=>records[k]||\'\';speakerPrepare=async()=>true;speakerRun=async(d,a)=>{calls.push(a);return {ok:true,route:a===\'disable\'?\'blocked\':\'ready\'}};',Object.assign(env,{records,calls}));
const p=Object.assign(env.root.data(),env.root.methods,{ready:true,startupScreen:false,silentAvailable:true,dir:'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',_jobs:{},later:(n,f)=>{jobs[n]=f},readStartup:async()=>{}});
(async()=>{
 await p.toggleSilent();assert.equal(p.modal,'silentInfo');assert.equal(p.silentInfoLeft,3);assert.equal(calls.length,0);await p.closeSilentInfo();assert.equal(records.silent_seen,undefined);
 now=3999;jobs.silentInfoTimer();assert.equal(p.silentInfoLeft,1);await p.closeSilentInfo();assert.equal(p.modal,'silentInfo');
 now=4000;jobs.silentInfoTimer();await p.closeSilentInfo();assert.equal(records.silent_seen,'1');assert.equal(p.modal,'');assert.equal(calls.length,0);
 await p.toggleSilent();assert.equal(p.silent,true);assert.equal(records.silent_mode,'1');assert.deepEqual(calls,['disable']);
 await p.toggleSilent();assert.equal(p.silent,false);assert.equal(records.silent_mode,'0');assert.deepEqual(calls,['disable','restore']);
 p.showSilentInfo();now+=2999;jobs.silentInfoTimer();await p.closeSilentInfo();assert.equal(p.modal,'silentInfo');now++;jobs.silentInfoTimer();await p.closeSilentInfo();
 for(const value of ['', 'nonsense','error unsupported','blocked integrated','interrupted integrated']){const parsed=env.parse(value);assert.equal(parsed.ok,['blocked integrated','interrupted integrated'].includes(value))}
 console.log('PASS first switch: zero audio commands; 2999ms blocked; 3000ms acknowledgement; saved once; explicit enable/restore; strict response parsing');
})().catch(e=>{console.error(e);process.exitCode=1});

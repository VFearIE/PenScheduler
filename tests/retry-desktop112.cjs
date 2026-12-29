const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');let now=0,calls=0,release;
const code=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>fs.readFileSync('view/'+n+'.js','utf8')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
const env={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',console,Date:{now:()=>now},setTimeout,clearTimeout,setInterval,clearInterval,aboutIconImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',speakerMutedImg:'',require(){throw Error('no native')},mock:()=>{calls++;return {ok:false,step:'状态未及时更新'}}};
vm.runInNewContext(code+'\ncompleteReset=()=>mock();this.api={reloadDesktop};',env);
const p=Object.assign(env.root.data(),env.root.methods,{ready:true,startupScreen:false,_jobs:{},later(n,f){this._jobs[n]=f}});
(async()=>{
 p.askConfirm('reset');now=10000;p._jobs.resetTimer();await p.runConfirmed();assert.equal(p.modal,'resetFailed');assert.equal(calls,1);assert(p._resetAuthorized);
 await p.retryReset();assert.equal(calls,2);assert.equal(p.modal,'resetFailed');assert.equal(now,10000,'retry adds no 10s gate');
 env.mock=()=>{calls++;return new Promise(r=>release=r)};const pending=p.retryReset();await p.retryReset();assert.equal(calls,3,'busy duplicate suppressed');release({ok:true});await pending;assert.equal(p.modal,'info');assert.equal(p._resetAuthorized,false);
 p.dismiss();await p.retryReset();assert.equal(calls,3);
 env.mock=()=>{calls++;return {ok:false,step:'test'}};p.askConfirm('reset');now+=10000;p._jobs.resetTimer();await p.runConfirmed();p.onHide();p.onShow();await p.retryReset();assert.equal(calls,4,'hide invalidates retry authorization');
 const commands=[];env.commands=commands;vm.runInNewContext("sh=async c=>{commands.push(c);return commands.length===1?'DESKTOP 123 456':'RELOAD_QUEUED'}",env);assert(await env.api.reloadDesktop());assert.match(commands[1],/kill -9 123/);assert.match(commands[1],/456/);assert.doesNotMatch(commands[1],/kill -9 1(?:\s|$)/);assert.doesNotMatch(commands[1],/\breboot\b/);
 console.log('PASS failed reset immediate authorized retry, no repeated countdown, busy/hide protection; desktop kill -9 targets verified PID/starttime and never init or reboot');
})().catch(e=>{console.error(e);process.exitCode=1});

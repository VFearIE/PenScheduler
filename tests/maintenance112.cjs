const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const r=n=>fs.readFileSync('view/'+n+'.js','utf8');let now=0,executed=[];
const source=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(r).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
const ctx={statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',console,Date:class extends Date{static now(){return now}},setTimeout,clearTimeout,setInterval,clearInterval,aboutIconImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',speakerMutedImg:'',require(){throw Error('no native expected')},executed};
vm.runInNewContext(source+"\nsh=async c=>{executed.push(c);return ''};completeReset=async()=>{executed.push('RESET');return {ok:true}};this.set=fn=>completeReset=fn;",ctx);
const p=Object.assign(ctx.root.data(),ctx.root.methods,{ready:true,startupScreen:false,visible:true,_jobs:{},later(n,fn){this._jobs[n]=fn}});
(async()=>{
 p.openReboot();assert.equal(p.modal,'rebootChoice');assert.equal(p.rebootChoice,'');p.confirmRebootChoice();assert.equal(p.modal,'rebootChoice');
 p.pickReboot('softReboot');assert.equal(p.rebootChoice,'softReboot');assert.equal(executed.length,0);p.pickReboot('reboot');assert.equal(p.rebootChoice,'reboot');p.dismiss();assert.equal(executed.length,0);
 p.openReboot();assert.equal(p.rebootChoice,'');p.pickReboot('reboot');p.confirmRebootChoice();assert.equal(p.modal,'confirm');assert.equal(p.action,'reboot');p.dismiss();
 p.openReboot();p.pickReboot('softReboot');p.confirmRebootChoice();assert.equal(p.action,'softReboot');assert.match(p.message,/重载词典笔桌面/);p.dismiss();
 p.askConfirm('reset');assert.equal(p.resetLeft,10);await p.runConfirmed();assert.equal(executed.length,0);now=9999;p._jobs.resetTimer();await p.runConfirmed();assert.equal(p.resetLeft,1);assert.equal(executed.length,0);
 now=10000;p._jobs.resetTimer();await p.runConfirmed();assert.deepEqual(executed,['RESET']);p.dismiss();
 p.askConfirm('reset');p.onHide();now+=20000;await p.runConfirmed();assert.equal(executed.length,1);p.onShow();p.dismiss();
 console.log('PASS independent reboot selection: no default/action on highlight, mutual choice, cancellation; separate confirmation; reset 9999ms blocked,10000ms executes once, hide cancels');
 // Disconnect must be allowed even when local create/renew state still says pending.
 let release,cancelCount=0;p.modal='assist';p.assistPending=true;p._assist={cancel(){cancelCount++;return new Promise(r=>release=r)}};
 const pending=p.cancelAssist();assert.equal(p.assistBusy,'正在断开');assert.equal(cancelCount,1);await p.cancelAssist();assert.equal(cancelCount,1);assert(p.assistProgress<100);release(true);await pending;assert.equal(p.assistBusy,'');assert.equal(p.assistFeedback,'连接已取消');
 console.log('PASS disconnect pending->busy overlay, one cancel only, progress capped before true result');
})().catch(e=>{console.error(e);process.exitCode=1});

const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source='const page={'+fs.readFileSync('view/network.js','utf8')+'};this.api=page;';
(async()=>{
 let settle;const pending=new Promise(r=>settle=r),events=[],ui=[],jobs={};
 let shellCalls=0;const env={console,Date,setTimeout,clearTimeout,UPLOAD_SECRET:'test',HOST:'https://example.invalid',RESOLVE:'',HINT:'hint',utf8:s=>s,toHex:s=>s,hmacSha256:()=>'',sh:async()=>{shellCalls++;return pending}};vm.runInNewContext(source,env);
 const p={...env.api,session:0,visible:true,dead:false,_jobs:jobs,later(n,f){jobs[n]=setTimeout(f,30000)},diagnosticEvent(n,d){events.push([n,d])},diagnosticFlush(){},info(t){ui.push(t)},dismiss(){ui.push('dismiss')},hint(){ui.push('hint')}};
 const request=p.send('{}','/tmp');p.visible=false;p.session++;settle('{"ok":true,"id":"late"}\n200');await request;assert.deepEqual(ui,[]);assert(events.some(([n,d])=>n==='upload.result'&&d.reason==='interrupted'));
 const count=shellCalls;await p.send('{}','/tmp');assert.equal(shellCalls,count);p.visible=true;await p.send('{}','/tmp',0);assert.equal(shellCalls,count);p.dead=true;await p.send('{}','/tmp',p.session);assert.equal(shellCalls,count);
 console.log('PASS upload inactive/dead/old epoch entry makes zero shell requests');
 console.log('PASS upload response after hide/session change records interruption without dismissing or changing new UI');
 const env2={console,setTimeout,clearTimeout};vm.runInNewContext(fs.readFileSync('view/journal.js','utf8')+'\nthis.create=createJournal;',env2);let writes=0;const j=env2.create(async c=>{if(c.startsWith('umask')){writes++;return 'JOURNAL_OK'}return ''},'/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data');j.event('app.show',{fps:30});assert(await j.close());assert.equal(writes,1);assert.equal(j.event('app.hide',{}),false);await j.close();assert.equal(writes,1);
 console.log('PASS journal close flushes final batch once, rejects later events and schedules no further write');
})().catch(e=>{console.error(e);process.exitCode=1});

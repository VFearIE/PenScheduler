const fs=require('fs'),cp=require('child_process'),vm=require('vm'),assert=require('assert/strict');
const tmp=fs.mkdtempSync('/tmp/awake-hook113-'),dir='/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',hook='/userdisk/skip_re/skip_login.sh';
fs.mkdirSync(tmp+dir,{recursive:true});fs.mkdirSync(tmp+'/userdisk/skip_re',{recursive:true});
const other='#!/bin/sh\n# third party\necho retained\n';fs.writeFileSync(tmp+hook,other,{mode:0o755});
const env={console,quote:s=>"'"+s.replace(/'/g,"'\\''")+"'",load:async(d,f)=>{try{return fs.readFileSync(tmp+d+'/'+f,'utf8').replaceAll(tmp,'').trim()}catch{return ''}},sh:async c=>cp.spawnSync('sh',['-c',c.replaceAll('/userdisk/',tmp+'/userdisk/')],{encoding:'utf8'}).stdout.trim().replaceAll(tmp,'')};
vm.runInNewContext(fs.readFileSync('view/startup.js','utf8')+'\n'+fs.readFileSync('view/awake.js','utf8')+'\nthis.api={syncAwakeBoot,editHook,startup};',env);
(async()=>{try{
 assert(await env.api.syncAwakeBoot(dir,true));let h=fs.readFileSync(tmp+hook,'utf8');assert.match(h,/awake-boot.sh/);assert(h.endsWith('# third party\necho retained\n'));assert.equal((h.match(/# \[笔上调度 系统休眠\]/g)||[]).length,1);
 assert(await env.api.syncAwakeBoot(dir,true));assert.equal(fs.readFileSync(tmp+hook,'utf8'),h);assert.equal((await env.api.startup(dir)).active,false,'awake boot must not imply FPS hold enabled');
 assert(await env.api.editHook(hook,dir,true));assert(fs.readFileSync(tmp+hook,'utf8').includes('/boot.sh'));assert(await env.api.editHook(hook,dir,false));assert(fs.readFileSync(tmp+hook,'utf8').includes('awake-boot.sh'),'FPS disable must retain persistent awake boot');
 assert(await env.api.syncAwakeBoot(dir,false));assert.equal(fs.readFileSync(tmp+hook,'utf8'),other);assert(!fs.existsSync(tmp+dir+'/awake-boot.sh'));assert(await env.api.syncAwakeBoot(dir,false));
 console.log('PASS real shell: awake bootstrap independent of FPS hold, repeated enable single entry, FPS disable preserves awake, disabling awake preserves third party and is idempotent');
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});

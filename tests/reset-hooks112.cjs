const fs=require('fs'),cp=require('child_process'),vm=require('vm'),assert=require('assert/strict');
const d='/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',tmp=fs.mkdtempSync('/tmp/reset-hooks112-');
const hook='/userdisk/skip_re/skip_login.sh';fs.mkdirSync(tmp+'/userdisk/skip_re',{recursive:true});fs.mkdirSync(tmp+d,{recursive:true});
const other='#!/bin/sh\n# unrelated\ntrue\n',line='[ -x '+d+'/boot.sh ] && '+d+'/boot.sh &';
fs.writeFileSync(tmp+hook,other+line.replaceAll('/userdisk/',tmp+'/userdisk/')+'\n',{mode:0o755});
let commands=[];
async function sh(c){commands.push(c);let text=c.replaceAll('/userdisk/',tmp+'/userdisk/');const r=cp.spawnSync('/bin/sh',['-c',text],{encoding:'utf8'});return r.stdout.trim().replaceAll(tmp,'');}
const ctx={sh,quote:s=>"'"+s.replace(/'/g,"'\\''")+"'",load:async()=>'',console};
vm.runInNewContext(fs.readFileSync('view/startup.js','utf8')+'\n'+fs.readFileSync('view/reset.js','utf8')+'\nthis.hooks=resetHooks;',ctx);
(async()=>{try{assert(await ctx.hooks(d));assert.equal(fs.readFileSync(tmp+hook,'utf8'),other);assert(await ctx.hooks(d));assert.equal(fs.readFileSync(tmp+hook,'utf8'),other);console.log('PASS real shell reset removes reused exact launch line, preserves third-party bytes, absent second hook, idempotent retry');}finally{fs.rmSync(tmp,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});

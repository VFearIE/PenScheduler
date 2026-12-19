const fs=require('fs'),cp=require('child_process'),vm=require('vm'),assert=require('assert/strict');
const fixture=fs.mkdtempSync('/tmp/ps110-hook-'),dir='/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',hook='/userdisk/skip_re/skip_login.sh';
for(const p of ['/userdisk/skip_re',dir])fs.mkdirSync(fixture+p,{recursive:true});
const original='#!/bin/sh\n# unrelated boot content\ntrue\n';fs.writeFileSync(fixture+hook,original,{mode:0o755});
let immutable=true,failLock=false,failMove=false;const ops=[];
const source=fs.readFileSync(require('path').join(__dirname,'../view/startup.js'),'utf8');
async function sh(c){let cmd=c.replaceAll('/userdisk/',fixture+'/userdisk/');
const bins=fixture+'/bin';fs.mkdirSync(bins,{recursive:true});
fs.writeFileSync(bins+'/lsattr','#!/bin/sh\necho "'+(immutable?'----i---------e-------':'--------------e-------')+' $2"\n',{mode:0o755});
fs.writeFileSync(bins+'/chattr','#!/bin/sh\necho "$1" >> "'+fixture+'/attrs"\n'+(failLock?'[ "$1" != +i ] || exit 1\n':'')+'exit 0\n',{mode:0o755});
if(failMove)fs.writeFileSync(bins+'/mv','#!/bin/sh\nexit 1\n',{mode:0o755});else{try{fs.unlinkSync(bins+'/mv')}catch{}}
const r=cp.spawnSync('/bin/sh',['-c',cmd],{encoding:'utf8',env:{...process.env,PATH:bins+':'+process.env.PATH}});return r.stdout.trim().replaceAll(fixture,'');}
const ctx={sh,quote:s=>"'"+s.replace(/'/g,"'\\''")+"'"};vm.runInNewContext(source+'\nthis.api={editHook,startup}',ctx);
(async()=>{try{
assert(await ctx.api.editHook(hook,dir,true));let content=fs.readFileSync(fixture+hook,'utf8');assert(content.includes('# [笔上调度]'));assert(content.endsWith('# unrelated boot content\ntrue\n'));assert.equal(fs.readFileSync(fixture+hook+'.ps-backup','utf8'),original);assert.deepEqual(fs.readFileSync(fixture+'/attrs','utf8').trim().split('\n'),['-i','+i']);
assert(await ctx.api.editHook(hook,dir,false));assert.equal(fs.readFileSync(fixture+hook,'utf8'),original);
failMove=true;assert(!await ctx.api.editHook(hook,dir,true));assert.equal(fs.readFileSync(fixture+hook,'utf8'),original);assert(fs.readFileSync(fixture+'/attrs','utf8').endsWith('+i\n'));
failMove=false;failLock=true;assert(!await ctx.api.editHook(hook,dir,true));
console.log('PASS immutable entry creation/removal, third party bytes, backup, failed rename re-lock, failed attribute restore reports failure');
}finally{fs.rmSync(fixture,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});

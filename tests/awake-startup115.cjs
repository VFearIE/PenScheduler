const fs=require('fs'),vm=require('vm'),cp=require('child_process'),os=require('os'),path=require('path'),assert=require('assert/strict');
const env={quote:s=>"'"+s.replace(/'/g,"'\\''")+"'"};
vm.runInNewContext(fs.readFileSync('view/awake.js','utf8')+'\nthis.boot=awakeBootText;',env);
const root=fs.mkdtempSync('/tmp/awake-startup115-');
function setup(name,replies,mode='1'){
 const d=path.join(root,name);fs.mkdirSync(d+'/assets',{recursive:true});fs.mkdirSync(d+'/bin');fs.writeFileSync(d+'/sleep_mode',mode);
 fs.writeFileSync(d+'/assets/awake-helper',`#!/bin/sh\necho "$1" >> calls\ni=$(wc -l < calls)\ncase "$i" in\n${replies.map((r,i)=>`${i+1}) printf '%s\\n' '${JSON.stringify(r)}';;`).join('\n')}\n*) echo '{"ok":false,"protected":false,"reason":"unexpected"}';;\nesac\n`,{mode:0o700});
 fs.writeFileSync(d+'/bin/sleep',"#!/bin/sh\n[ ! -f cancel-during-wait ] || echo 0 > sleep_mode\nexit 0\n",{mode:0o700});fs.writeFileSync(d+'/boot.sh',env.boot(d),{mode:0o700});return d;
}
function run(d){return cp.spawnSync('sh',[d+'/boot.sh'],{cwd:d,env:{...process.env,PATH:d+'/bin:'+process.env.PATH},encoding:'utf8',timeout:6000})}
const missing={ok:false,protected:false,user:true,reason:'idle-daemon-missing-ambiguous-or-paused'};
const good={ok:true,protected:true,user:true,reason:'protected'};
try{
 let d=setup('late-daemon',[missing,missing,good]);assert.equal(run(d).status,0);assert.equal(fs.readFileSync(d+'/calls','utf8').trim().split('\n').length,3);assert.match(fs.readFileSync(d+'/awake-boot.log','utf8'),/protected/);
 assert(!fs.existsSync(d+'/poweroff'));console.log('PASS real boot script: delayed stock daemon retries twice then protection confirmed');
 d=setup('off',[good],'0');assert.equal(run(d).status,0);assert(!fs.existsSync(d+'/calls'));
 d=setup('reset',[good]);fs.writeFileSync(d+'/reset.pending','1');assert.equal(run(d).status,0);assert(!fs.existsSync(d+'/calls'));console.log('PASS saved off/reset never acquires protection');
 d=setup('cancel',[missing,good]);fs.writeFileSync(d+'/cancel-during-wait','1');assert.equal(run(d).status,0);assert.equal(fs.readFileSync(d+'/calls','utf8').trim(),'user-on');console.log('PASS disabling selection while waiting prevents late startup');
 d=setup('foreign',[{ok:false,protected:false,reason:'foreign-mount'}]);assert.equal(run(d).status,1);assert.equal(fs.readFileSync(d+'/calls','utf8').trim(),'user-on');console.log('PASS foreign mount does not retry or report success');
 d=setup('bounded',Array(30).fill(missing));assert.equal(run(d).status,1);assert.equal(fs.readFileSync(d+'/calls','utf8').trim().split('\n').length,30);console.log('PASS bounded30 startup attempts retain final reason and never claim protection');
}catch(e){console.error(e);process.exitCode=1}finally{fs.rmSync(root,{recursive:true,force:true})}

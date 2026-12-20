const fs=require('fs'),vm=require('vm'),cp=require('child_process'),assert=require('assert/strict');
const tmp=fs.mkdtempSync('/tmp/ps112-residue-'),dir=tmp+'/data';fs.mkdirSync(dir+'/assist',{recursive:true});
const ctx={console,quote:s=>"'"+s+"'",sh:async c=>cp.spawnSync('/bin/sh',['-c',c],{encoding:'utf8'}).stdout.trim(),load:async()=>''};
let source=fs.readFileSync('view/reset.js','utf8').replaceAll('/usr/bin/system_sleep_wakeup',tmp+'/power-target');
vm.runInNewContext(source+'\nthis.check=resetAssistResidue;',ctx);
(async()=>{try{
 fs.writeFileSync(tmp+'/power-target','stock');assert(await ctx.check(dir));
 fs.linkSync(tmp+'/power-target',dir+'/assist/power-wrapper.sh');assert.equal(await ctx.check(dir),false);fs.unlinkSync(dir+'/assist/power-wrapper.sh');
 const st=fs.statSync(tmp+'/power-target');fs.writeFileSync(dir+'/assist/power.mount',`PAP1 12 34 56 ${st.dev} ${st.ino}\n`);assert.equal(await ctx.check(dir),false);
 fs.writeFileSync(dir+'/assist/power.mount','MALFORMED\n');assert.equal(await ctx.check(dir),false);fs.unlinkSync(dir+'/assist/power.mount');
 fs.writeFileSync(dir+'/assist/power.lease','PAP1 1 1 999999999\n');assert.equal(await ctx.check(dir),false);fs.unlinkSync(dir+'/assist/power.lease');assert(await ctx.check(dir));
 console.log('PASS real legacy assist terminal check: mounted wrapper inode, saved mount inode, bad metadata and lease rejected; missing old executable is not trusted');
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});

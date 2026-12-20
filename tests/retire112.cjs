const fs=require('fs'),vm=require('vm'),cp=require('child_process'),assert=require('assert/strict');
const tmp=fs.mkdtempSync('/tmp/ps112-retire-'),d=tmp+'/data';fs.mkdirSync(d);let currentDir=d;
const read=n=>fs.readFileSync(n,'utf8');
const ctx={console,quote:s=>"'"+s.replace(/'/g,"'\\''")+"'",load:async(dir,n)=>{try{return read(dir+'/'+n).trim()}catch{return ''}},sh:async c=>cp.spawnSync('sh',['-c',c],{encoding:'utf8'}).stdout.trim()};
vm.runInNewContext(read('view/startup.js')+'\nthis.retire=retireHelper',ctx);
const owned=()=>"#!/bin/sh\n# HOLD108 PenScheduler 1.1.1.\nD='"+d+"'\n";
(async()=>{let worker;try{
 fs.writeFileSync(d+'/boot.sh',owned());fs.writeFileSync(d+'/boot.sh.disabled','FOREIGN');assert.equal(await ctx.retire(d,'boot'),false);assert.equal(read(d+'/boot.sh.disabled'),'FOREIGN');assert(fs.existsSync(d+'/boot.sh'));
 fs.unlinkSync(d+'/boot.sh.disabled');
 fs.writeFileSync(d+'/hold.lock',''); // A leftover free lock does not prove old workers used it.
 // Simulate the historical read-before-delay sequence with a finite inert worker.
 fs.writeFileSync(d+'/target_fps','60');fs.writeFileSync(d+'/boot.sh','#!/bin/sh\nF=$(cat '+d+'/target_fps) || exit 1\necho READY > '+d+'/ready\nsleep 0.4\necho "$F" >> '+d+'/writes\n');
 worker=cp.spawn('/bin/sh',[d+'/boot.sh'],{stdio:'ignore'});
 while(!fs.existsSync(d+'/ready'))await new Promise(r=>setTimeout(r,10));
 assert.equal(await ctx.retire(d,'boot'),false,'live old worker must block completion');
 await new Promise(resolve=>worker.once('exit',resolve));
 assert.equal(await ctx.retire(d,'boot'),true);fs.appendFileSync(d+'/writes','30\n');await new Promise(r=>setTimeout(r,100));assert.equal(read(d+'/writes'),'60\n30\n');
 console.log('PASS real retire: foreign disabled file untouched; live no-lock helper prevents success; retry after bounded exit; no write after restored baseline');
 }finally{if(worker&&worker.exitCode===null)worker.kill();fs.rmSync(tmp,{recursive:true,force:true})}})().catch(e=>{console.error(e);process.exitCode=1});

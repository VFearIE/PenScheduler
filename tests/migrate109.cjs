const fs=require('node:fs'),vm=require('node:vm'),cp=require('node:child_process'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(p,'utf8'), old=process.argv[2]
const code=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>read('view/'+n+'.js')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.page=').replace('/*HOLD_SOURCE*/null',()=>JSON.stringify(read('view/hold.sh'))).replace('/*SMOOTH_SOURCE*/null',()=>JSON.stringify(read('view/smooth.sh')))
const root=fs.mkdtempSync('/tmp/ps-up-'),d='/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data', D=root+d, H=root+'/userdisk/skip_re/skip_login.sh';fs.mkdirSync(D,{recursive:true});
const write=(p,v)=>fs.writeFileSync(p,v,{mode:0o700});
const file=(n)=>D+'/'+n
let mockPid=81
write(root+'/pidof','#!/bin/sh\ncat '+root+'/pid\n');write(root+'/pid','81\n');write(root+'/usleep','#!/bin/sh\nsleep 0.05\n');write(root+'/stat','81 (miniapp) S '+'0 '.repeat(18)+'4100 0\n');write(root+'/get_pcba_version','#!/bin/sh\necho RK3562_Y02_V0\n');
const exec=cmd=>{
 if(cmd.startsWith('curl -s -m 3 '))return '{"ret":0}'
 const safe=cmd.replaceAll('/userdisk/',root+'/userdisk/').replaceAll('/userdata/',root+'/userdata/').replaceAll('/proc/$p/stat',root+'/stat').replaceAll('/proc/$pid/stat',root+'/stat').replaceAll('sleep 4','sleep 0.18');
 let r=cp.spawnSync('sh',['-c',safe],{cwd:root,encoding:'utf8',env:{...process.env,PATH:root+':'+process.env.PATH},timeout:10000});
 if(r.error)throw r.error;return r.stdout.trim().replaceAll(root,'').replaceAll('sleep 0.18','sleep 4').replaceAll('/stat','/proc/$pid/stat')
};
const env={console,clearInterval,setInterval,setTimeout,clearTimeout,aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',require:()=>({Shell:{execAsync:async cmd=>({output:exec(cmd)})}})};
vm.runInNewContext(code+'\nthis.api={setStartup,startup,inspectHold,launchLine,initNativeSafety,nativeSafety}',env);const {setStartup,startup,inspectHold,launchLine,initNativeSafety,nativeSafety}=env.api;
const locked=()=>exec(`cd ${d}; (exec 8<hold.lock; if flock -n 8; then echo no;else echo yes;fi)`)==='yes';
const wait=n=>new Promise(r=>setTimeout(r,n));
async function run(){
 await initNativeSafety('RK3562_Y02_V0');assert.equal(nativeSafety().blocked,false)
 assert.equal((await startup(d)).match,'absent');assert(await setStartup(d,true,60));assert(locked());assert.equal(await inspectHold(d),'LIVE');const initial=read(H);assert.equal(initial.split('# [笔上调度]').length,2);
 assert(await setStartup(d,false,60));assert(!locked());assert.equal(read(H),'#!/bin/sh\n');console.log('PASS empty app data + absent hook -> single live worker -> stop and release lock');
 const other='#!/bin/sh\n# third party\ntrue\n';write(H,other);assert(await setStartup(d,true,48));assert.equal(read(file('target_fps')),'48');assert(await setStartup(d,true,48));assert.equal(read(H).split('# [笔上调度]').length,2);assert(await setStartup(d,false,48));assert.equal(read(H),other);assert(!locked());
 fs.renameSync(D,D+'.prior');fs.mkdirSync(D);assert(await setStartup(d,true,60));assert(locked());assert(await setStartup(d,false,60));assert.equal(read(H),other);console.log('PASS repeated enable, disable, reinstall with empty data; unrelated text byte-identical');
 if(!old)return;
 const v=read(old).replace('__DIR__',d).replace('__CLASS__','A').replaceAll('/userdisk/',root+'/userdisk/').replaceAll('/proc/$pid/stat',root+'/stat').replaceAll('sleep 4','sleep 0.18');write(file('boot.sh'),v);write(H,other+'# [笔上调度]\n'+rootLine()+'\n');const before=read(H);
 exec(`cd ${d}; (setsid /bin/sh ${d}/boot.sh applied </dev/null >/dev/null 2>&1 &); sleep 0.35`);assert(locked());assert.equal(await inspectHold(d),'LEGACY');assert(await setStartup(d,true,60));assert(locked());assert.equal(await inspectHold(d),'LIVE');assert.equal(read(H),before);assert.equal(read(file('boot.sh.pre109')),v);assert(await setStartup(d,false,60));assert(!locked());assert.equal(read(H),other);console.log('PASS active older worker -> backup -> release lock -> 1.0.9 LIVE, unchanged hook, stop');
}
function rootLine(){return launchLine(d).replaceAll('/userdisk/',root+'/userdisk/')}
run().catch(e=>{console.error(e.stack.slice(0,450));process.exitCode=1}).finally(async()=>{if(fs.existsSync(file('boot.sh')))fs.renameSync(file('boot.sh'),file('boot.sh.quit'));await wait(300);fs.rmSync(root,{recursive:true,force:true})})

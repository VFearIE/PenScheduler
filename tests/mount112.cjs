const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path')
const root=fs.mkdtempSync('/tmp/ps112-mount-'),bin=root+'/bin',dir=root+'/data',target=root+'/system/cfg.json',table=root+'/mountinfo',trace=root+'/trace'
fs.mkdirSync(bin);fs.mkdirSync(dir);fs.mkdirSync(path.dirname(target))
const baseline='{"screen":{"fps_max":30,"width":960},"preserved":"yes"}'
fs.writeFileSync(root+'/original',baseline)
const mock=`#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=process.env.MOCK_ROOT,cmd=path.basename(process.argv[1]),args=process.argv.slice(2),target=root+'/system/cfg.json',table=root+'/mountinfo';
if(cmd==='cat'){
 if(args[0]==='/proc/self/mountinfo'){
  if(fs.existsSync(root+'/readfail'))process.exit(2);
  const old=fs.readFileSync(table,'utf8');process.stdout.write(old);
  if(fs.existsSync(root+'/failnext')){fs.unlinkSync(root+'/failnext');fs.writeFileSync(root+'/readfail','1')}
  process.exit(0)
 }
 process.stdout.write(cp.execFileSync('/bin/cat',args));process.exit(0)
}
if(cmd==='mount'){
 if(args[0]!=='--bind'||args[2]!==target||!args[1].startsWith(root+'/'))process.exit(9);
 fs.appendFileSync(root+'/trace','mount\\n');
 if(fs.existsSync(root+'/mountfail'))process.exit(1);
 if(fs.existsSync(root+'/mountlie'))process.exit(0);
 fs.unlinkSync(target);fs.linkSync(args[1],target);
 fs.appendFileSync(table,'2 1 0:1 '+args[1]+' '+target+' rw - ext4 /dev/mock rw\\n');process.exit(0)
}
if(cmd==='umount'){
 if(args.length!==1||args[0]!==target)process.exit(9);
 fs.appendFileSync(root+'/trace','umount\\n');
 if(fs.existsSync(root+'/umountfail'))process.exit(1);
 if(fs.existsSync(root+'/umountlie'))process.exit(0);
 fs.unlinkSync(target);fs.copyFileSync(root+'/original',target);
 fs.writeFileSync(table,fs.readFileSync(table,'utf8').split('\\n').filter(s=>!s.includes(' '+target+' ')).join('\\n'));
 if(fs.existsSync(root+'/postfail'))fs.writeFileSync(root+'/readfail','1');process.exit(0)
}
process.exit(9)
`
for(const name of ['cat','mount','umount'])fs.writeFileSync(bin+'/'+name,mock,{mode:0o755})
const source=fs.readFileSync('view/startup.js','utf8'),a=source.indexOf('async function syncCfgMount(dir,fps){'),b=source.indexOf('async function disableHold',a)
const commands=[]
const env={CFG_PATH:target,LEVELS:[10,20,30,40,50,60],SUPPORTED_LEVELS:[10,20,30,40,45,48,50,60],quote:s=>"'"+String(s).replace(/'/g,"'\\''")+"'",sh:async command=>{
 commands.push(command)
 const result=cp.spawnSync('/bin/sh',['-c',command],{encoding:'utf8',env:{...process.env,MOCK_ROOT:root,PATH:bin+':'+process.env.PATH}})
 if(result.error)throw result.error
 return result.stdout.trim()
}}
vm.runInNewContext(source.slice(a,b)+';this.clear=clearCfgMount;this.sync=syncCfgMount',env)
const cfg=dir+'/cfg.json'
function reset(){
 for(const item of ['readfail','failnext','umountfail','umountlie','postfail','mountfail','mountlie'])fs.rmSync(root+'/'+item,{force:true})
 for(const item of [cfg,target,trace])fs.rmSync(item,{force:true})
 fs.writeFileSync(cfg,baseline);fs.copyFileSync(root+'/original',target)
 fs.writeFileSync(table,'1 0 0:1 / / rw - ext4 /dev/mock rw\n');fs.writeFileSync(trace,'')
}
function mounted(kind='own'){
 const from=kind==='own'?cfg:root+'/foreign';if(kind!=='own')fs.writeFileSync(from,'{"screen":{"fps_max":40},"foreign":true}')
 fs.unlinkSync(target);fs.linkSync(from,target)
 fs.appendFileSync(table,'2 1 0:1 '+from+' '+target+' rw - ext4 /dev/mock rw\n')
}
const flag=name=>fs.writeFileSync(root+'/'+name,'1')
const operations=()=>fs.readFileSync(trace,'utf8')
async function main(){
 reset();flag('readfail');assert.equal(await env.clear(dir),false);assert.equal(env.clear.lastResult,'failed');assert.equal(operations(),'')
 assert.equal(await env.sync(dir,60),false);assert.equal(operations(),'')
 reset();fs.writeFileSync(table,'');assert.equal(await env.clear(dir),false)
 reset();fs.writeFileSync(table,'malformed\n');assert.equal(await env.clear(dir),false)
 reset();mounted('foreign');const foreign=fs.readFileSync(target,'utf8')
 assert.equal(await env.clear(dir),true);assert.equal(env.clear.lastResult,'foreign');assert.equal(operations(),'');assert.equal(fs.readFileSync(target,'utf8'),foreign)
 assert.equal(await env.sync(dir,60),false);assert.equal(env.sync.lastResult,'foreign');assert.equal(operations(),'')
 reset();mounted();fs.unlinkSync(cfg);assert.equal(await env.clear(dir),false);assert.equal(operations(),'')
 reset();mounted();fs.renameSync(cfg,cfg+'.old');fs.writeFileSync(cfg,baseline)
 assert.equal(await env.clear(dir),false);assert.equal(operations(),'');fs.unlinkSync(cfg+'.old')
 reset();mounted();flag('umountlie');assert.equal(await env.clear(dir),false);assert.equal(operations(),'umount\n')
 reset();mounted();flag('umountfail');assert.equal(await env.clear(dir),false)
 reset();mounted();flag('postfail');assert.equal(await env.clear(dir),false);assert.equal(operations(),'umount\n')
 reset();mounted();assert.equal(await env.clear(dir),true);assert.equal(env.clear.lastResult,'clear');assert.equal(operations(),'umount\n')
 assert.equal(await env.clear(dir),true);assert.equal(operations(),'umount\n')
 reset();fs.unlinkSync(cfg);assert.equal(await env.clear(dir),true);assert.equal(operations(),'')
 reset();mounted();fs.appendFileSync(table,'3 1 0:1 '+cfg+' '+target+' rw - ext4 /dev/mock rw\n')
 assert.equal(await env.clear(dir),false);assert.equal(operations(),'')
 reset();assert.equal(await env.sync(dir,60),true);assert.equal(env.sync.lastResult,'own');assert.equal(operations(),'mount\n')
 assert.equal(JSON.parse(fs.readFileSync(target)).screen.fps_max,60);assert.equal(JSON.parse(fs.readFileSync(target)).preserved,'yes')
 assert.equal(await env.sync(dir,50),true);assert.equal(operations(),'mount\numount\nmount\n')
 assert.equal(JSON.parse(fs.readFileSync(target)).screen.fps_max,50)
 assert.equal(await env.clear(dir),true);assert.equal(fs.readFileSync(target,'utf8'),baseline)
 reset();flag('mountlie');assert.equal(await env.sync(dir,60),false)
 reset();mounted();flag('umountlie');assert.equal(await env.sync(dir,60),false);assert.equal(operations(),'umount\n')
 reset();flag('failnext');assert.equal(await env.sync(dir,60),false);assert.equal(operations(),'mount\n')
 console.log('PASS mount112: table failure/empty/malformed, foreign preserved, missing/replaced private inode refused, unmount failure/residue/recheck failure, idempotent clear, stacked mounts, verified sync/update, false mount ACK rejected; no real mounts')
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}))

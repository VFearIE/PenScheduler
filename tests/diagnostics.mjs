// Isolated host tests: no network, device writes or native modules.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
const root=new URL('../',import.meta.url),read=name=>fs.readFileSync(new URL(name,root),'utf8')
const lib=await import('data:text/javascript;base64,'+Buffer.from(read('src/lib/report.js')).toString('base64'))
const timers=new Map();let next=0,clock=1700000000000
const env={setTimeout:(fn,ms)=>{const id=++next;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id),Date,Math,Number,Promise,console}
vm.runInNewContext(read('view/journal.js')+'\nthis.create=createJournal;this.limits=JOURNAL_LIMITS',env)
const dir='/userdata/miniapp/data/mini_app/pkg/8001910000000099/data'
function storage(){
    const slots=new Map(),commands=[];let fail=false
    return {slots,commands,setFail:value=>{fail=value},async read(cmd){
        commands.push(cmd)
        assert.equal(spawnSync('sh',['-n'],{input:cmd,encoding:'utf8'}).status,0)
        const slot=cmd.match(/events\.([01])\.json/)[1]
        if(cmd.startsWith('[ -f '))return slots.get(slot)||''
        if(fail)throw Error('PRIVATE token=abc pairing=123456 notes=secret command=secret')
        const body=cmd.match(/printf %s '([^']*)' > "\$t"/)[1]
        slots.set(slot,body);return 'JOURNAL_OK'
    }}
}
const disk=storage(),journal=env.create(disk.read,dir,{now:()=>clock})
assert.equal(journal.event('PRIVATE',{token:'secret'}),false)
journal.event('app.start',{version:'1.1.0',token:'PRIVATE',command:'PRIVATE',boot:'f00df00d-0000-0000-0000-000000000000'})
assert.equal(timers.size,1)
for(let n=0;n<50;n++)journal.event('upload.result',{ok:false,stage:'send',reason:'network',error:'PRIVATE',pairing:'123456'})
assert.equal(timers.size,1);assert.equal(journal.snapshot().events.length,2)
assert.equal(journal.snapshot().events[1].repeat,50)
assert.equal(await journal.flush(),true);assert.equal(timers.size,0)
assert.equal(disk.slots.size,1)
let snap=journal.snapshot();snap.events[0].data.token='PRIVATE';assert.doesNotMatch(JSON.stringify(journal.snapshot()),/PRIVATE|123456/)
clock+=3000;journal.transition('target_fps',30,60,true);await journal.flush()
assert.equal(disk.slots.size,2)
const restarted=env.create(disk.read,dir,{now:()=>clock+1});await restarted.init()
assert.equal(restarted.snapshot().events.length,3)
assert.equal(restarted.snapshot().events[2].data.after,60)
const generation=restarted.snapshot().generation
disk.slots.set(String(generation%2),'truncated PRIVATE')
const recovered=env.create(disk.read,dir,{now:()=>clock+2});await recovered.init()
assert.equal(recovered.snapshot().events.length,2)
assert.equal(recovered.snapshot().generation,generation-1)
console.log('PASS journal privacy, burst coalescing, restart persistence, corrupt-slot fallback')
for(let i=0;i<500;i++){clock+=3000;journal.event('fps.apply',{fps:i%2?30:60,stage:'apply',ok:true})}
await journal.flush();snap=journal.snapshot()
assert.equal(snap.events.length,128);assert(snap.dropped>300)
for(const body of disk.slots.values())if(body.startsWith('{'))assert(Buffer.byteLength(body)<=49152)
const failing=env.create(disk.read,dir,{now:()=>clock});await failing.init();disk.setFail(true)
failing.event('app.failure',{stage:'run',reason:'exception',message:'PRIVATE'})
assert.equal(await failing.flush(),false);assert.equal(failing.snapshot().storage,'write_failed');assert.equal(failing.snapshot().write_failures,1)
assert.equal(timers.size,0);disk.setFail(false);assert.equal(await failing.flush(),true)
const invalid=env.create(()=>{throw Error('must not execute')},'/tmp/unrelated')
invalid.event('app.start',{version:'1.1.0'});assert.equal(await invalid.flush(),false)
console.log('PASS 128-event/48KiB bounds, no retry loop, IO failure recovery, invalid path gate')
const bootDisk=storage();let bootId='aaaaaaaa-0000-0000-0000-000000000000'
const bootRead=cmd=>cmd.startsWith('head -c 40 /proc/')?bootId+'\n\n45.67 89.00':bootDisk.read(cmd)
await env.create(bootRead,dir,{now:()=>clock}).start('1.1.0')
bootId='bbbbbbbb-0000-0000-0000-000000000000';clock+=3000
const nextBoot=env.create(bootRead,dir,{now:()=>clock});await nextBoot.start('1.1.0')
assert.equal(nextBoot.snapshot().boot_context.current.boot,bootId)
assert.equal(nextBoot.snapshot().boot_context.previous.boot,'aaaaaaaa-0000-0000-0000-000000000000')
assert.equal(nextBoot.snapshot().boot_context.current.uptime_s,45)
assert.equal(timers.size,0)
console.log('PASS start API, retained previous boot context, sanitized uptime')
const actualDir=fs.mkdtempSync(path.join(os.tmpdir(),'ps110-journal-'))
try{
 const io=cmd=>{const result=spawnSync('sh',['-c',cmd.split(dir).join(actualDir)],{encoding:'utf8',timeout:3000});return result.stdout.trim()}
 const real=env.create(io,dir,{now:()=>clock});real.event('app.start',{version:'1.1.0'});await real.flush()
 clock+=3000;real.event('fps.apply',{fps:60,ok:true,stage:'apply'});await real.flush()
 const persisted=env.create(io,dir,{now:()=>clock});await persisted.init()
 assert.equal(persisted.snapshot().events.length,2)
 for(const name of fs.readdirSync(actualDir)){assert.match(name,/^events\.[01]\.json$/);assert.equal(fs.statSync(path.join(actualDir,name)).mode&0o777,0o600)}
}finally{fs.rmSync(actualDir,{recursive:true,force:true})}
console.log('PASS actual atomic shell persistence, 0600 files, no temporary-file accumulation')

const calls=[],boot='abcdefab-1234-1234-1234-123456abcdef'
function fixture(cmd){
    calls.push(cmd);assert.equal(spawnSync('sh',['-n'],{input:cmd,encoding:'utf8'}).status,0)
    if(cmd.includes('RUNTIME110'))return `RUNTIME110=1\nBOOT=${boot}\nUP=1234.56 2345.67\nLOAD=0.12 0.34 1.20\nWAKE=42\nIRQ=5\nSCREEN=screen_on=0\nSLEEP=s2idle [deep]\nPID=42\nSTART_TICKS=99\nPROCESSES=1\nPROCESS_STATE=S\nMemAvailable: 12345 kB\nThreads: 20\nSUSPEND_success=7\nPRIVATE token=password`
    if(cmd.includes('RECEIPTS110'))return 'RECEIPTS110=1\nFILE=target_fps\n60\nFILE=model_mode\nC\nFILE=layout_mode\nlandscape\nFILE=extreme_mode\n0\nFILE=hold.status\n42-99 1\nFILE=smooth.state\n42-99 C 60 0 600000000 0\nFILE=resume.pending\n42-99 60 f00df00d-0000-0000-0000-000000000000\nFILE=resume.ok\n42-99 60 16 30 f00df00d-0000-0000-0000-000000000000\nboot.sh=executable\nsmooth.sh=present\nLOCK_hold=123\nLOCKPID_hold=456\nHOOK_PRESENT=1\nHOOK_EXEC=1\nHOOK_MATCHES=1\nHOOK_ENTRY=1\nHOOK_TARGET=data\nHOOK_IMMUTABLE=1\nPRIVATE=notes'
    if(cmd.includes('EVENTS110'))return 'EVENTS110=1\nEVENTS_SOURCE=hold.events.1\n1700000000 sleep 42-99 60\n1700000001 wake 42-99 60\nEVENTS_SOURCE=hold.events\n1700000002 resume-gap 42-99 60\n1700000003 apply-ok 42-99 60\n1700000004 PRIVATE 42-99 60\n1700000005 start none 0\nPRIVATE token=abc pairing=123456'
    return 'TRACE110=1\nSOURCE=previous_boot\npanic=1\noom=0\nSOURCE=app_log\napp_failure=2\nPRIVATE token=abc'
}
const runtime=await lib.collectRuntimeInfo(fixture,dir)
assert.equal(calls.length,4);assert.equal(runtime.state.boot_id,boot);assert.equal(runtime.state.screen_on,false)
assert.equal(runtime.state.start_ticks,99);assert.equal(runtime.state.suspend.success,7)
assert.equal(runtime.helpers.settings.target_fps,60);assert.equal(runtime.helpers.receipts.hold.matches_process,true)
assert.equal(runtime.helpers.receipts.hold.boot_verified,false)
assert.equal(runtime.helpers.receipts.restore_ok.previous_fps,30)
assert.equal(runtime.helpers.scripts.boot,'executable');assert.equal(runtime.helpers.hook.matches,1)
assert.equal(runtime.helpers.locks.hold.owner_pid,456)
assert.equal(runtime.helper_events.events.length,5);assert.equal(runtime.helper_events.events[2].name,'resume-gap')
assert.equal(runtime.traces.previous_boot_available,true)
assert.doesNotMatch(JSON.stringify(runtime),/PRIVATE|password|token|pairing|f00df00d/)
assert.doesNotMatch(calls.join('\n'),/fpsctl|setRenderConfig|\/assist|assistance|cmdline|\/environ|curl|\bflock\b|\bmount\b|\breboot\b/)
assert(calls.every(cmd=>cmd.includes('timeout ')&&cmd.includes('head -c 8193')))
console.log('PASS passive runtime/boot/sleep, hook attrs, lock owner, receipts, hold events, trace counts, redaction')
const absent=await lib.collectRuntimeInfo(()=>'',dir)
assert.deepEqual(absent.failed,['state','helpers','helper_events','traces'])
const refused=await lib.collectRuntimeInfo(()=>{throw Error('PRIVATE')},dir)
assert.deepEqual(refused.failed,['state','helpers','helper_events','traces'])
const oversize=await lib.collectRuntimeInfo(()=>('PRIVATE'.repeat(1500)),dir)
assert.equal(oversize.failed.length,4)
const cancelled=await lib.collectRuntimeInfo(()=>{throw Error('must not execute')},dir,()=>false)
assert.equal(cancelled.missing.length,4)
const noDir=await lib.collectRuntimeInfo(fixture,dir+'/../private')
assert(noDir.missing.includes('helpers')&&noDir.missing.includes('helper_events'))
const timeout=await lib.collectRuntimeInfo(()=>new Promise(()=>{}),dir,()=>true,15)
assert.deepEqual(timeout.timeouts,['state']);assert.equal(timeout.missing.length,3)
console.log('PASS missing tools/data, cancellation, oversized output, deadline and path rejection')

// Run the actual kernel/app trace shell (with paths redirected to synthetic temporary fixtures).
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ps110-diag-'))
try{
 fs.writeFileSync(path.join(tmp,'log'),'kernel panic PRIVATE=abc\n[PS110] restore failed pairing=123456\nI/O error password=secret\n')
 const trace=calls.find(cmd=>cmd.includes('TRACE110'))
 const script=trace.replace('/userdata/applog/YD_PEN_APP.log.1',path.join(tmp,'log')).replace('/userdata/applog/YD_PEN_APP.log',path.join(tmp,'absent'))
 const result=spawnSync('sh',['-c',script],{encoding:'utf8',timeout:4000})
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/panic=1/);assert.match(result.stdout,/storage=1/);assert.match(result.stdout,/app_failure=1/)
 assert.doesNotMatch(result.stdout,/PRIVATE|123456|password|secret/)
}finally{fs.rmSync(tmp,{recursive:true,force:true})}
console.log('PASS actual bounded trace command on synthetic private log input')
assert.equal(timers.size,0)

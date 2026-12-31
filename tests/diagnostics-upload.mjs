// Upload orchestration isolated from concurrent core safety work: mock all native/FPS operations.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {spawnSync} from 'node:child_process'
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8')
const timers=new Map();let timer=0
const env={console,setTimeout:(fn,ms)=>{const id=++timer;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id),Promise,Date,Math,Number,
  HINT:'hint',HOST:'https://example.invalid',RESOLVE:'--resolve example.invalid:443:127.0.0.1',APP_VERSION:'1.1.0',UPLOAD_SECRET:'test',
  toHex:()=> 'test-signature',hmacSha256:()=>[],utf8:x=>x,nativeClass:()=>false,modelClass:()=> 'A'}
vm.runInNewContext(read('view/journal.js')+'\nthis.methods={'+read('view/network.js')+'}',env)
const dir='/userdata/miniapp/data/mini_app/pkg/8001910000000099/data'
function page(){
 const jobs={},p={...env.methods,_jobs:jobs,dir,session:1,dead:false,visible:true,fps:50,modelMode:'auto',autoClass:'A',restoreError:false,
 later(name,fn,ms){jobs[name]=env.setTimeout(fn,ms)},info(title,message){this.modal='info';this.title=title;this.message=message},
 show(type,title,message){this.modal=type;this.title=title;this.message=message},dismiss(){this.modal=''},run:(_name,fn)=>fn(),
 measure:async()=>({ok:true,accepted10:true,accepted60:true}),diagnosticFlush:async()=>true}
 return p
}
const commands=[];let responses=[]
env.sh=async cmd=>{commands.push(cmd);assert.equal(spawnSync('sh',['-n'],{input:cmd,encoding:'utf8'}).status,0);return responses.shift()||''}
const p=page();responses=['\n000\nDNS','{"ok":true,"id":"upload-test"}\n200']
await p.send('{"app":{}}',dir)
assert.equal(commands.length,2);assert.match(commands[1],/--resolve/)
let events=p._journal.snapshot().events
assert.equal(events.at(-1).data.ok,true);assert.equal(events.at(-1).data.status,200)
assert.equal(events.at(-2).data.stage,'fallback')
responses=['rate limited private token=abc\n429'];await p.send('{}',dir)
events=p._journal.snapshot().events;assert.equal(events.at(-1).data.status,429);assert.equal(events.at(-1).data.reason,'http')
responses=['PRIVATE pairing=123456 command=anything\nnot-http'];await p.send('{}',dir)
assert.equal(p._journal.snapshot().events.at(-1).data.reason,'network')
assert.doesNotMatch(JSON.stringify(p._journal.snapshot()),/PRIVATE|123456|anything|token|command/)
console.log('PASS DNS fallback, verified URL unchanged, 429 and invalid response evidence, no raw errors')
let release
const normalShell=env.sh
const timeoutPage=page()
env.sh=cmd=>cmd.startsWith('curl ')?new Promise(resolve=>{release=resolve}):Promise.resolve('')
const stuck=timeoutPage.send('{}',dir)
timers.get(timeoutPage._jobs.upload).fn();release('PRIVATE token=secret\n000');await stuck
assert.equal(timeoutPage._journal.snapshot().events.at(-1).data.reason,'timeout')
const hidden=page();hidden.dead=true;env.sh=async()=>'';await hidden.send('{}',dir)
assert.equal(hidden._journal.snapshot().events.at(-1).data.reason,'interrupted')
env.sh=normalShell
console.log('PASS send deadline and destroyed-page failures recorded without response content')
let collectedOptions,posted,saveOk=true
const report=()=>({app:{},hardware:{board:'Orange_V0'},engine:{},fps:{},diagnostics:{}})
env.collectInfo=async(_read,_active,_deadline,options)=>{collectedOptions=options;return report()}
env.save=async(_dir,_file,body)=>{posted=JSON.parse(body);return saveOk}
async function upload(confirmed){
 const target=page();target.send=async()=>{};const pending=target.doUploadLog()
 for(let n=0;n<50 && target.modal!=='note';n++)await Promise.resolve()
 assert.equal(target.modal,'note');target.suppText='explicit optional note';target.finishNote(confirmed);
 for(let n=0;n<20;n++){await Promise.resolve();for(const [id,job] of [...timers])if(job.ms===0||job.ms===240){timers.delete(id);job.fn()}}
 await pending
 return target
}
const uploaded=await upload(true)
assert.equal(collectedOptions.runtime,true);assert.equal(collectedOptions.dir,dir)
assert.equal(posted.user_note,'explicit optional note');assert.equal(posted.app.version,'1.1.0')
assert(posted.events.events.some(e=>e.name==='upload.begin'))
assert(posted.events.events.some(e=>e.name==='restore.result'))
assert.doesNotMatch(JSON.stringify(posted.events),/explicit optional note/)
assert.equal(posted.engine.setrender_ok,true);assert.equal(posted.fps.restore_accepted,true)
const cancelled=await upload(false)
assert(cancelled._journal.snapshot().events.some(e=>e.name==='upload.cancel'))
saveOk=false;const failed=await upload(true)
assert(failed._journal.snapshot().events.some(e=>e.data.stage==='save'&&e.data.reason==='io'))
console.log('PASS runtime opt-in, old payload fields and explicit note, journal snapshot, cancellation/save failure')
for(const target of [p,timeoutPage,hidden,uploaded,cancelled,failed])await target._journal.flush()
for(const id of [...timers.keys()])env.clearTimeout(id)
assert.equal(timers.size,0)

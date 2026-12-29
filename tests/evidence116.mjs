import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const source=readFileSync(new URL('../src/lib/evidence.js',import.meta.url),'utf8')
const {collectEvidenceInfo,fitEvidenceUpload}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const dir='/userdata/miniapp/data/mini_app/pkg/8001910000000099/data'
const sha=b=>createHash('sha256').update(b).digest('hex')
const frame=(name,body,rc=0)=>`E116_BEGIN:${name}\n${body}\n\nE116_RC=${rc}\nE116_END:${name}`
function file(bytes,change={}){
 const b=Buffer.from(bytes),meta={hash:sha(b),after:sha(b),size:b.length,stat:'1:2:'+b.length+':4:5:6',...change}
 return 'E116_FILE\nRESOLVED=/usr/bin/test\nREQUESTED='+meta.size+'\nBEFORE='+meta.stat+'\nSHA256='+meta.hash+'\nDATA\n'+(meta.b64===undefined?b.toString('base64'):meta.b64)+'\nDATA_END\nAFTER_SHA256='+meta.after+'\nAFTER='+(meta.afterstat||meta.stat)+'\nSTATUS=read\nE116_FILE_END'
}
const name=cmd=>/^# E116:([a-z0-9_-]+)/.exec(cmd)[1]
let count=0
async function run(title,fn){await fn();console.log('ok '+(++count)+' '+title)}
await run('binary, NUL, non UTF-8 and CRLF survive trimmed transport',async()=>{
 const bytes=Buffer.from([0,255,128,13,10,35,33,10,65,0]),cmds=[]
 const out=await collectEvidenceInfo(async cmd=>{cmds.push(cmd);return frame(name(cmd),name(cmd).startsWith('file')?file(bytes):'TECHNICAL=1').replace(/\n/g,'\r\n').trim()},dir)
 assert.equal(out.complete,true);assert.equal(out.files.length,50)
 assert.equal(out.summary.sections_total,63);assert.equal(out.summary.sections_ok,63);assert.equal(out.summary.complete,true);assert.equal(out.summary.bytes,Buffer.byteLength(JSON.stringify(out)))
 for(const f of out.files){assert.equal(f.status,'complete');assert.deepEqual(Buffer.from(f.raw_base64,'base64'),bytes);assert.equal(f.captured_sha256,sha(bytes))}
 assert.deepEqual(Object.keys(out.sections),['identity','power-context','power-state','runtime','audio-state','amplifiers','input','topology','power-topology','libraries','touch-layout','screen','audio'])
 for(const cmd of cmds)execFileSync('/bin/sh',['-n'],{input:cmd})
 assert.ok(cmds.every(cmd=>!/(?:\bchmod\b|\breboot\b|\baplay\b|\bcset\b|\bsset\b|\benviron\b|\bcmdline\b|S98usb|adb)/i.test(cmd)))
 assert.ok(out.upload.bytes===Buffer.byteLength(JSON.stringify(out)))
})
await run('full 128 KiB scripts and known SHA-256 vectors',async()=>{
 for(const bytes of [Buffer.alloc(0),Buffer.from('abc'),Buffer.alloc(131072,0xf3)]){
  let live=true
  const out=await collectEvidenceInfo(async cmd=>{live=false;return frame(name(cmd),file(bytes))},dir,()=>true,Date.now()+45000,()=>{live=false})
  assert.equal(out.files[0].captured_sha256,sha(bytes));assert.equal(out.files[0].complete,true)
 }
})
await run('hash corruption, length mismatch, changed source, oversized file and malformed base64 never full',async()=>{
 for(const [bytes,opts,status] of [[Buffer.from('abc'),{hash:'0'.repeat(64),after:'0'.repeat(64)},'hash-mismatch'],[Buffer.from('abc'),{size:4},'length-mismatch'],[Buffer.from('abc'),{afterstat:'changed'},'changed'],[Buffer.alloc(262144),{size:300000},'truncated'],[Buffer.from('abc'),{b64:'YQ==='},'invalid-base64'],[Buffer.from('abc'),{b64:'YR=='},'invalid-base64']]){
  const out=await collectEvidenceInfo(async cmd=>frame(name(cmd),name(cmd).startsWith('file')?file(bytes,opts):'OK'),'',()=>true)
  assert.equal(out.files[0].status,status);assert.equal(out.files[0].complete,false)
 }
})
await run('unsupported tools, shell timeout, missing terminator and permission have distinct outcomes',async()=>{
 for(const [body,rc,expected] of [['E116_UNSUPPORTED_TIMEOUT',0,'unsupported'],['BODY',124,'timeout'],['E116_FILE\nSTATUS=permission',0,'permission'],['E116_FILE\nSTATUS=missing',0,'missing'],['E116_FILE\nSTATUS=unsupported\nTOOL=sha256sum',0,'unsupported']]){
  const out=await collectEvidenceInfo(async cmd=>body==='E116_UNSUPPORTED_TIMEOUT'?body:frame(name(cmd),body,rc),dir)
  assert.equal(out.files[0].status,expected);assert.equal(out.files[0].complete,false)
 }
 const out=await collectEvidenceInfo(async cmd=>'E116_BEGIN:'+name(cmd)+'\nE116_FILE',dir)
 assert.equal(out.files[0].status,'truncated')
})
await run('active and deadline checked before and after every await',async()=>{
 let calls=0,live=true
 const out=await collectEvidenceInfo(async cmd=>{calls++;live=false;return frame(name(cmd),file('abc'))},dir,()=>live)
 assert.equal(calls,1);assert.equal(out.files.length,0);assert.equal(out.missing[0].reason,'cancelled')
 await collectEvidenceInfo(async()=>{throw Error('must not execute')},dir,()=>true,Date.now()-1)
 const before=await collectEvidenceInfo(async()=>{throw Error('must not execute')},dir,()=>false)
 assert.equal(before.missing[0].reason,'cancelled')
})
await run('strict app dir whitelist rejects shell injection and progress reports metadata only',async()=>{
 const cmds=[],progress=[]
 await collectEvidenceInfo(async cmd=>{cmds.push(cmd);return frame(name(cmd),name(cmd).startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')},dir+"';touch /tmp/NO;#",()=>true,Date.now()+45000,p=>progress.push(p))
 assert.equal(cmds.length,29);assert.ok(cmds.every(c=>!c.includes('touch /tmp/NO')))
 assert.ok(progress.length>0);assert.ok(progress.every(p=>!p.text&&!p.raw_base64))
})
await run('6 MiB default and 2 MiB explicit budget preserve legacy summaries without mutation',async()=>{
 const info={summary:{kernel:'old',unicode:'中文😀'},enhancement:{scripts:{sleep:{text:'keep this'}}},evidence:{collector:'evidence116',complete:true,files:[{path:'/usr/bin/system_sleep_wakeup',complete:true,raw_base64:'A'.repeat(1700000)}],sections:{audio:{complete:true,text:'音'.repeat(700000)}}}}
 const original=JSON.stringify(info),a=fitEvidenceUpload(info),b=fitEvidenceUpload(info,2097152)
 assert.deepEqual(a.summary,info.summary);assert.deepEqual(b.enhancement,info.enhancement)
 assert.ok(Buffer.byteLength(JSON.stringify(a))<=6291456);assert.ok(Buffer.byteLength(JSON.stringify(b))<=2097152)
 assert.equal(b.evidence.files[0].raw_base64,info.evidence.files[0].raw_base64)
 assert.equal(b.evidence.sections.audio.status,'omitted-upload-budget');assert.equal(JSON.stringify(info),original)
 assert.throws(()=>fitEvidenceUpload({summary:'x'.repeat(1000)},100),RangeError)
 assert.equal(a.evidence.upload.bytes,Buffer.byteLength(JSON.stringify(a)))
})
await run('raw budget is bounded and no data padding is emitted',async()=>{
 const out=await collectEvidenceInfo(async cmd=>frame(name(cmd),name(cmd).startsWith('file')?file(Buffer.alloc(131072)):('technical\n'.repeat(30000))),dir)
 assert.ok(out.raw_bytes<=4194304);assert.ok(Buffer.byteLength(JSON.stringify(out))<=6291456)
 assert.ok(out.missing.some(x=>x.reason==='raw-byte-budget'))
})
await run('real shell bounded file protocol hashes original fixture bytes',async()=>{
 const root=mkdtempSync(join(tmpdir(),'evidence116-')),data=join(root,'data'),fixture=join(data,'boot.sh'),bytes=Buffer.concat([Buffer.from('#!/bin/sh\r\n'),Buffer.from([255,0,128])])
 mkdirSync(data);writeFileSync(fixture,bytes)
 try{
  const out=await collectEvidenceInfo(async cmd=>{
   const n=name(cmd)
   if(!n.startsWith('file'))return frame(n,'OK')
   if(cmd.includes(dir+'/boot.sh')){
    const raw=execFileSync('/bin/sh',['-c',cmd.replace(dir+'/boot.sh',fixture)],{encoding:'utf8',maxBuffer:500000})
    return raw.trim().replace(/\n/g,'\r\n')
   }
   return frame(n,'E116_FILE\nSTATUS=missing')
  },dir)
  const f=out.files.find(f=>f.path===dir+'/boot.sh')
  assert.equal(f.complete,true);assert.equal(f.captured_sha256,sha(bytes));assert.deepEqual(Buffer.from(f.raw_base64,'base64'),bytes)
 }finally{rmSync(root,{recursive:true,force:true})}
})
await run('read-only ALSA enumerates all fixture controls and exposes nested timeout',async()=>{
 const root=mkdtempSync(join(tmpdir(),'evidence116-audio-')),card=join(root,'card0'),tool=join(root,'amixer')
 mkdirSync(card)
 writeFileSync(tool,'#!/bin/sh\ncase "$3" in info) echo info;; controls) echo "numid=1,iface=MIXER,name=Speaker";echo "numid=2,iface=MIXER,name=Headphone";; cget) echo "$4 values=on"; case "$4" in numid=2) exit 124;; esac;; *) exit 9;; esac\n',{mode:0o700})
 try{
  const out=await collectEvidenceInfo(async cmd=>{
   if(name(cmd)==='audio')return execFileSync('/bin/sh',['-c',cmd.replace('/proc/asound/card[0-9]*',root+'/card[0-9]*')],{encoding:'utf8',env:{...process.env,PATH:root+':'+process.env.PATH},maxBuffer:500000})
   return frame(name(cmd),name(cmd).startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')
  },'')
  assert.match(out.sections.audio.text,/numid=1 values=on/);assert.match(out.sections.audio.text,/numid=2 values=on/)
  assert.match(out.sections.audio.text,/CONTROLS_RC=0/);assert.equal(out.sections.audio.status,'partial');assert.equal(out.summary.timeouts,1)
 }finally{rmSync(root,{recursive:true,force:true})}
})

await run('event originals reject parent symlinks; >49KiB remains lossless and >128KiB is explicit truncated',async()=>{
 const root=mkdtempSync(join(tmpdir(),'evidence-event-boundary-')),data=join(root,'data'),privateDir=join(root,'private');mkdirSync(data);mkdirSync(privateDir)
 const path=dir+'/events.0.json',original=Buffer.alloc(60000,65);writeFileSync(join(data,'events.0.json'),original)
 const real=async cmd=>{
  const n=name(cmd)
  if(!cmd.includes(path))return frame(n,n.startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')
  return execFileSync('/bin/sh',['-c',cmd.replaceAll(path,join(data,'events.0.json'))],{encoding:'utf8',maxBuffer:500000}).trim()
 }
 try{
  let out=await collectEvidenceInfo(real,dir);let f=out.files.find(x=>x.path===path);assert(f.complete);assert.deepEqual(Buffer.from(f.raw_base64,'base64'),original)
  writeFileSync(join(data,'events.0.json'),Buffer.alloc(300000,66));out=await collectEvidenceInfo(real,dir);f=out.files.find(x=>x.path===path);assert.equal(f.status,'truncated');assert.equal(f.complete,false);assert(out.missing.some(x=>x.path===path))
  rmSync(data,{recursive:true});writeFileSync(join(privateDir,'events.0.json'),'PRIVATE_FIXTURE_MARKER');execFileSync('ln',['-s',privateDir,data]);out=await collectEvidenceInfo(real,dir);f=out.files.find(x=>x.path===path);assert.equal(f.status,'unsafe-path');assert(!f.raw_base64);assert(!JSON.stringify(out).includes('PRIVATE_FIXTURE_MARKER'))
 }finally{rmSync(root,{recursive:true,force:true})}
})

const status={ok:true,available:true,enabled:true,multiplier:2.5,reason:'',scope:'Falcon-inertial-distance-only',calls:17}
function touchRead(values,changes={}){
 return async cmd=>{
  const n=name(cmd)
  if(!n.startsWith('file'))return frame(n,'OK')
  const key=Object.keys(values).find(k=>cmd.includes(dir+'/'+k))
  return frame(n,key?file(values[key],changes[key]||{}):'E116_FILE\nSTATUS=missing')
 }
}
const touchValues={'touch_gain_factor':'2.5\n','touch_gain_mode':'1\n','touch_gain_seen':'1\n','touch.resume':'unconfirmed\n','touch-boot.sh':'#!/bin/sh\n# fixture only\n'}
await run('verified ASCII preference and native snapshot normalize without inferring boot success',async()=>{
 const input={...status,privateExtra:'PRIVATE_OPTION_MARKER'}
 const out=await collectEvidenceInfo(touchRead(touchValues),dir,()=>true,Date.now()+45000,undefined,{touchState:input})
 const t=out.touch_gain
 assert.equal(t.selected_factor,2.5);assert.equal(t.actual_factor,2.5);assert.equal(t.selected_enabled,true);assert.equal(t.seen,true)
 assert.equal(t.enabled,true);assert.equal(t.available,true);assert.equal(t.native_ok,true);assert.equal(t.calls,17)
 assert.equal(t.factor_mismatch,false);assert.equal(t.enabled_mismatch,false);assert.equal(t.support_reason,'');assert.equal(t.scope,status.scope)
 assert.deepEqual(t.boot_restore,{resume:'unconfirmed',script_present:true,confirmed:null,reason:'receipt-contract-unavailable'})
 assert.equal(t.complete,true);assert.deepEqual(out.summary.touch_gain,t)
 assert.equal(t.source.selected_factor,'verified-file:touch_gain_factor');assert.equal(t.source.actual_factor,'options.touchState.multiplier')
 assert(!JSON.stringify(out).includes('PRIVATE_OPTION_MARKER'));assert.equal(input.multiplier,2.5)
 assert.equal(out.summary.bytes,Buffer.byteLength(JSON.stringify(out)))
})
await run('missing native fields remain null; false remains false; no default preference is fabricated',async()=>{
 const out=await collectEvidenceInfo(touchRead({}),dir)
 for(const k of ['selected_factor','actual_factor','selected_enabled','seen','enabled','available','native_ok','factor_mismatch','enabled_mismatch'])assert.equal(out.touch_gain[k],null)
 assert.equal(out.touch_gain.policy.default_factor,2.9);assert.equal(out.touch_gain.boot_restore.script_present,false)
 assert.equal(out.touch_gain.complete,false);assert(out.touch_gain.missing.some(x=>x.field==='enabled'&&x.reason==='native-state-not-provided'))
 const r=await collectEvidenceInfo(touchRead(touchValues),dir,()=>true,Date.now()+45000,undefined,{touchState:{ok:false,enabled:false}})
 assert.equal(r.touch_gain.enabled,false);assert.equal(r.touch_gain.available,null);assert.equal(r.touch_gain.native_ok,false);assert.equal(r.touch_gain.actual_factor,null)
 assert.equal(r.touch_gain.enabled_mismatch,true);assert.equal(r.touch_gain.factor_mismatch,null)
})
await run('native evidence is a pre-await snapshot with strict booleans and factor mismatch',async()=>{
 const s={...status,multiplier:3.1,enabled:false},read=touchRead(touchValues)
 const out=await collectEvidenceInfo(async cmd=>{s.multiplier=9;s.enabled=true;return read(cmd)},dir,()=>true,Date.now()+45000,undefined,{touchState:s})
 assert.equal(out.touch_gain.actual_factor,3.1);assert.equal(out.touch_gain.enabled,false);assert.equal(out.touch_gain.factor_mismatch,true);assert.equal(out.touch_gain.enabled_mismatch,true)
 const bad=await collectEvidenceInfo(read,dir,()=>true,Date.now()+45000,undefined,{touchState:{ok:1,available:'true',enabled:0,multiplier:2.55,reason:'private\ntext',scope:{},calls:-1}})
 for(const k of ['native_ok','available','enabled','actual_factor','support_reason','scope','calls'])assert.equal(bad.touch_gain[k],null)
 assert(!JSON.stringify(bad).includes('private\\ntext'))
})
await run('factor is bounded 0.1..10 step 0.1; ASCII and verified hashes are mandatory',async()=>{
 for(const [text,want] of [['0.1',0.1],['10.0',10],['.5',0.5],['2',2],['2.50',null],['0',null],['10.1',null],['2.55',null],['1e0',null],['NaN',null],['2.5\u0000',null],['２.５',null]]){
  const out=await collectEvidenceInfo(touchRead({...touchValues,touch_gain_factor:text}),dir)
  assert.equal(out.touch_gain.selected_factor,want,text)
 }
 for(const change of [{hash:'0'.repeat(64),after:'0'.repeat(64)},{afterstat:'changed'},{size:200000},{b64:'YR=='}]){
  const out=await collectEvidenceInfo(touchRead(touchValues,{touch_gain_factor:change}),dir)
  assert.equal(out.touch_gain.selected_factor,null);assert(out.touch_gain.missing.some(x=>x.field==='selected_factor'))
 }
 for(const [key,field] of [['touch_gain_mode','selected_enabled'],['touch_gain_seen','seen']]){
  const out=await collectEvidenceInfo(touchRead({...touchValues,[key]:'true'}),dir)
  assert.equal(out.touch_gain[field],null)
 }
 const disabled=await collectEvidenceInfo(touchRead({...touchValues,touch_gain_mode:'0',touch_gain_seen:'0'}),dir)
 assert.equal(disabled.touch_gain.selected_enabled,false);assert.equal(disabled.touch_gain.seen,false)
})
await run('input identity includes only fixed DT properties and no event-stream or ioctl claim',async()=>{
 const cmds=[]
 await collectEvidenceInfo(async cmd=>{cmds.push(cmd);return frame(name(cmd),name(cmd).startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')},dir)
 const input=cmds.find(c=>name(c)==='input')
 for(const field of ['modalias','id/bustype','id/vendor','id/product','id/version','driver','of_node','touchscreen-size-x','touchscreen-size-y','touchscreen-swapped-x-y'])assert(input.includes(field),field)
 assert.match(input,/ABS_RESOLUTION=unavailable-without-EVIOCGABS/)
 assert(!/head[^\n]*\/dev\/input|cat[^\n]*\/dev\/input|udevadm|getevent|evtest/.test(input))
 assert.equal(cmds.length,63);assert(cmds.every(c=>!c.includes('touchboot*')))
})
await run('new touch settings retain canonical-path privacy under parent symlink replacement',async()=>{
 const root=mkdtempSync(join(tmpdir(),'evidence-touch-private-')),privateDir=join(root,'private'),link=join(root,'data');mkdirSync(privateDir)
 writeFileSync(join(privateDir,'touch_gain_factor'),'PRIVATE_TOUCH_FIXTURE_MARKER');execFileSync('ln',['-s',privateDir,link])
 const path=dir+'/touch_gain_factor'
 try{
  const out=await collectEvidenceInfo(async cmd=>{
   if(cmd.includes(path))return execFileSync('/bin/sh',['-c',cmd.replaceAll(path,join(link,'touch_gain_factor'))],{encoding:'utf8',maxBuffer:500000})
   return frame(name(cmd),name(cmd).startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')
  },dir)
  const f=out.files.find(x=>x.path===path)
  assert.equal(f.status,'unsafe-path');assert.equal(f.complete,false);assert(!f.raw_base64);assert.equal(out.touch_gain.selected_factor,null)
  assert(!JSON.stringify(out).includes('PRIVATE_TOUCH_FIXTURE_MARKER'))
 }finally{rmSync(root,{recursive:true,force:true})}
})

await run('input shell fixtures expose driver identity and reject private DT property symlink',async()=>{
 const root=mkdtempSync(join(tmpdir(),'evidence-input-')),device=join(root,'event0/device'),dt=join(root,'dt/touch'),driver=join(root,'driver')
 mkdirSync(device,{recursive:true});mkdirSync(dt,{recursive:true});mkdirSync(driver)
 writeFileSync(join(root,'devices'),'I: Bus=0018 Vendor=1234\n')
 writeFileSync(join(device,'name'),'Fixture Touch\n');writeFileSync(join(device,'modalias'),'input:b0018v1234\n')
 writeFileSync(join(device,'properties'),'2\n');writeFileSync(join(dt,'compatible'),Buffer.from('fixture,touch\0'))
 writeFileSync(join(root,'private'),'PRIVATE_DT_FIXTURE_MARKER')
 execFileSync('ln',['-s',driver,join(device,'driver')]);execFileSync('ln',['-s',dt,join(device,'of_node')])
 execFileSync('ln',['-s',join(root,'private'),join(dt,'touchscreen-size-x')])
 try{
  const out=await collectEvidenceInfo(async cmd=>{
   if(name(cmd)!=='input')return frame(name(cmd),name(cmd).startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')
   const replaced=cmd.replaceAll('/proc/bus/input/devices',join(root,'devices')).replace('/sys/class/input/event*/device',join(root,'event*/device')).replaceAll('/sys/firmware/devicetree/base/',join(root,'dt/'))
   return execFileSync('/bin/sh',['-c',replaced],{encoding:'utf8',maxBuffer:500000})
  },'')
  const text=out.sections.input.text
  assert.match(text,/Fixture Touch/);assert.match(text,/input:b0018v1234/);assert(text.includes(driver))
  assert(text.includes(Buffer.from('fixture,touch\0').toString('base64')));assert.match(text,/OF_PROPERTY_RC=1/)
  assert.equal(out.sections.input.status,'partial');assert(!JSON.stringify(out).includes('PRIVATE_DT_FIXTURE_MARKER'))
 }finally{rmSync(root,{recursive:true,force:true})}
})
console.log('passed '+count+' evidence116 tests including touch diagnostics')

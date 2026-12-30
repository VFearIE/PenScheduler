import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import os from 'node:os'
import path from 'node:path'
import cp from 'node:child_process'
import crypto from 'node:crypto'

const core = fs.readFileSync('view/core.js','utf8').replace(/^import .+$/gm,'')
const p5 = '1605307879cae1d5038e9289e3231302'
const cherry = '3125cef087dd8df1f3fe98166201a2a0'
const olive = '1250150b0a37b111b33bc6c1bd8a798f'
const melon = 'e0f4427dcb628ff5b775b30e9edfda91'
function harness(){
  const calls={shell:[],load:0,probe:0,set:[]}
  let reply=`FALCON=${p5}\nMODULE=verified`, fps=30, probeOk=true
  const env={console,aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',require(name){
    if(name==='bridge')return {Shell:{execAsync:async cmd=>{calls.shell.push(cmd);return {output:typeof reply==='function'?await reply(cmd):reply}}}}
    assert.equal(name,'fpsctl_rates117');calls.load++
    return {probe(){calls.probe++;return JSON.stringify({ok:probeOk,fps,intervalMs:Math.floor(1000/fps),hasGetter:true})},setFps(f){calls.set.push(f);fps=f;return JSON.stringify({ok:true,fps:f})}}
  }}
  vm.runInNewContext(core+'\nthis.api={initNativeSafety,authorizeModelOverride,nativeSafety,nativeFailureMessage,detectModel,probeNativeFps,setNativeFps,setLevel,command:NATIVE_IDENTITY_CMD}',env)
  return {...env.api,calls,reply(v){reply=v},failProbe(){probeOk=false}}
}
{
  const h=harness()
  assert.equal(h.probeNativeFps(),null)
  assert.equal(h.setNativeFps(60),false)
  assert.equal(await h.setLevel(60,'C'),false)
  assert.equal(h.calls.load,0)
  assert.equal(h.calls.shell.length,0)
  assert.equal(h.authorizeModelOverride('C').blocked,true,'uninitialized override must not enable native access')
  for(const [board,dt,cls] of [
    ['Cherry-3566_V0','','D'],['RK3566_Cherry_V0','','D'],
    ['RK3566_Unknown_V0','Rockchip RK3566 Youdao CHERRY Board','D'],
    ['unknown','X3S','D'],['X3S','','D'],['unknown','','未知'],['','','未知'],
    ['RK3566_Unknown_V0','','C']
  ]){
    const s=await h.initNativeSafety(board,dt)
    assert.equal(h.detectModel(board,dt),cls)
    assert.equal(s.cls,cls)
    assert.equal(s.blocked,true)
    assert.equal(s.allowed,false)
    for(const route of ['A','B','C','D','未知'])assert.equal(await h.setLevel(60,route),false)
    assert.equal(h.probeNativeFps(),null)
    assert.equal(h.setNativeFps(60),false)
    assert.match(h.nativeFailureMessage(),cls==='D'?/暂时无法适配.*等待开发者适配/:/尚未验证/)
  }
  assert.deepEqual(h.calls,{shell:[],load:0,probe:0,set:[]})
  console.log('PASS uninitialized/D/unknown automatic routes: zero native load, probe, writes or debug POST')
}
{
  for(const mode of ['A','B','C']){
    const h=harness();await h.initNativeSafety('Cherry-3566_V0')
    assert.equal(await h.setLevel(60,mode),false,'route argument alone is not authorization')
    const s=h.authorizeModelOverride(mode)
    assert.equal(s.cls,mode);assert.equal(s.override,true);assert.equal(s.blocked,false)
    assert.equal(s.allowed,mode!=='A')
    assert.deepEqual(h.calls,{shell:[],load:0,probe:0,set:[]},'authorization must be side-effect free')
    h.reply('{"ret":0}')
    assert.equal(await h.setLevel(60,mode),true)
    if(mode==='A'){
      assert.equal(h.calls.load,0);assert.equal(h.calls.shell.length,1)
      assert.match(h.calls.shell[0],/--unix-socket \/var\/run\/miniapp-dbg\.socket/)
      assert.match(h.calls.shell[0],/setRenderConfig/)
    }else{
      assert.equal(h.calls.shell.length,0);assert.equal(h.calls.load,1)
      assert.equal(h.calls.probe,2);assert.deepEqual(h.calls.set,[60])
      assert.equal(await h.setLevel(50,mode==='B'?'C':'B'),false,'native routes must match authorization')
    }
    h.authorizeModelOverride('auto')
    const before={shell:h.calls.shell.length,load:h.calls.load,probe:h.calls.probe,set:h.calls.set.length}
    for(const route of ['A','B','C','D'])assert.equal(await h.setLevel(50,route),false)
    assert.equal(h.probeNativeFps(),null);assert.equal(h.nativeSafety().cls,'D')
    assert.deepEqual({shell:h.calls.shell.length,load:h.calls.load,probe:h.calls.probe,set:h.calls.set.length},before)
    h.authorizeModelOverride(mode);assert.equal(h.nativeSafety().blocked,false)
    h.authorizeModelOverride('D');assert.equal(h.nativeSafety().blocked,true)
    assert.equal(h.nativeSafety().cls,'D')
  }
  console.log('PASS explicit A/B/C override uses normal socket/native route; auto/D revokes it without native access')
}
{
  const h=harness(), s=await h.initNativeSafety('Almond_V0')
  assert.equal(s.allowed,true);assert.equal(s.blocked,false);assert.equal(h.calls.load,0)
  for(const f of [10,20,30,40,50,60])assert.equal(await h.setLevel(f,'C'),true)
  assert.equal(h.calls.load,1);assert.deepEqual(h.calls.set,[10,20,30,40,50,60])
  assert.equal(h.calls.shell.length,1)
  assert.equal(await h.setLevel(77,'C'),false)
  assert.equal(await h.setLevel(40,'B'),false)
  h.failProbe();assert.equal(await h.setLevel(40,'C'),false)
  assert.equal(h.calls.set.length,6)
  await h.initNativeSafety('Cherry-3566_V0')
  assert.equal(h.probeNativeFps(),null);assert.equal(h.calls.probe,13)
  console.log('PASS exact P5 fingerprint: six levels and readback retained; rejection revokes cached module')
}
{
  for(const reply of ['',`FALCON=${p5}\nMODULE=unknown`,'FALCON=bad\nMODULE=verified']){
    const h=harness();h.reply(reply)
    const s=await h.initNativeSafety('Almond_V0')
    assert.equal(s.allowed,false);assert.equal(s.blocked,true)
    assert.equal(h.probeNativeFps(),null);assert.equal(await h.setLevel(60,'C'),false)
    assert.equal(h.calls.load,0)
  }
  {
    const h=harness();h.reply(`FALCON=${cherry}\nMODULE=verified`)
    const s=await h.initNativeSafety('Almond_V0')
    assert.equal(s.allowed,true);assert.equal(s.blocked,false);assert.equal(s.reason,'validated_runtime')
    assert.equal(await h.setLevel(60,'C'),true)
    assert.equal(h.calls.load,1);assert.equal(h.calls.probe,3);assert.deepEqual(h.calls.set,[60])
  }
  {
    const h=harness();h.reply(`FALCON=${cherry}\nMODULE=verified`);h.failProbe()
    const s=await h.initNativeSafety('Almond_V0')
    assert.equal(s.allowed,false);assert.equal(s.blocked,true);assert.equal(s.reason,'unverified_engine')
    assert.equal(h.calls.load,1);assert.equal(await h.setLevel(60,'C'),false);assert.deepEqual(h.calls.set,[])
  }
  for(const [board,hash] of [['RK3562_Olive_V0',olive],['RK3562_Melon_V0',melon]]){
    const h=harness();h.reply(`FALCON=${hash}\nMODULE=verified`)
    assert.equal((await h.initNativeSafety(board)).allowed,true)
    assert.equal(await h.setLevel(50,'B'),true)
    h.reply(`FALCON=${p5}\nMODULE=verified`)
    assert.equal((await h.initNativeSafety(board)).allowed,true,'same-board runtime-compatible Falcon must be accepted')
    assert.equal(await h.setLevel(60,'B'),true)
  }
  console.log('PASS unknown same-board Falcon uses runtime probe; stale module and incomplete identity remain denied; X6P/Melon and Olive retained')
}
{
  const h=harness();await h.initNativeSafety('RK3562_Y02_V0');h.reply('{"ret":0}')
  assert.equal(await h.setLevel(60,'A'),true)
  assert.equal(h.calls.load,0);assert.equal(h.calls.shell.length,1)
  assert.match(h.calls.shell[0],/setRenderConfig/)
  assert.equal(await h.setLevel(60,'C'),false)
  let finish;h.reply(()=>new Promise(r=>{finish=r}))
  const pending=h.initNativeSafety('Almond_V0')
  await h.initNativeSafety('Cherry-3566_V0')
  finish(`FALCON=${p5}\nMODULE=verified`);await pending
  assert.equal(h.nativeSafety().blocked,true)
  console.log('PASS A debug route retained; late identity result cannot re-enable revoked native access')
}
// Exercise the actual shell identity command using isolated files, not a native
// module mock: deleted/replaced files and stale-module maps must fail closed.
{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'ps-native-id-'))
  try{
    fs.mkdirSync(path.join(d,'bin'));fs.mkdirSync(path.join(d,'lib'))
    fs.writeFileSync(path.join(d,'bin/pidof'),'#!/bin/sh\necho 123\n',{mode:0o700})
    const lib=path.join(d,'lib/libfalcon.so'),maps=path.join(d,'maps')
    fs.writeFileSync(lib,'fixture Falcon bytes')
    const md5=crypto.createHash('md5').update(fs.readFileSync(lib)).digest('hex')
    const line=(file,inode=fs.statSync(file).ino,suffix='')=>`1000-2000 r-xp 00000000 00:01 ${inode} ${file}${suffix}\n`
    let cmd=harness().command.replaceAll('/proc/$p/maps',`'${maps}'`)
    cmd=cmd.replaceAll(String.raw`^\/(usr\/)?lib\/libfalcon\.so$`,String.raw`\/libfalcon\.so$`)
      .replaceAll(/\/(?:usr\/)?lib\/libfalcon\.so/g,lib)
    const run=()=>cp.spawnSync('/bin/sh',['-c',cmd],{env:{...process.env,PATH:path.join(d,'bin')+':'+process.env.PATH},encoding:'utf8'})
    fs.writeFileSync(maps,line(lib))
    let result=run();assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),`FALCON=${md5}\nMODULE=verified`)
    fs.writeFileSync(maps,line(lib,fs.statSync(lib).ino+1));assert.notEqual(run().status,0)
    fs.writeFileSync(maps,line(lib,fs.statSync(lib).ino,' (deleted)'));assert.notEqual(run().status,0)
    fs.writeFileSync(maps,line(lib)+line(lib,fs.statSync(lib).ino,' (deleted)'));assert.notEqual(run().status,0)
    fs.writeFileSync(maps,line(lib)+line('/tmp/other/libfalcon.so',99));assert.notEqual(run().status,0)
    const stale=path.join(d,'lib/libjsapi_fpsctl_old.so');fs.writeFileSync(stale,'stale')
    fs.writeFileSync(maps,line(lib)+line(stale));result=run()
    assert.notEqual(result.status,0);assert.match(result.stdout,/MODULE=unknown/)
    // Installer changes SONAME/dynstr, retaining code and constant offsets.
    // Keep this checked against the shipped binary, so a rebuild must update
    // the admission fingerprint intentionally rather than silently drifting.
    const module=path.join(d,'lib/libjsapi_fpsctl_123.so')
    cmd=cmd.replaceAll('/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/',d+'/')
    cmd=cmd.replaceAll(d+'/[ab]/libs/',d+'/lib/')
    const packaged=fs.readFileSync('src/libs/arm64/libjsapi_fpsctl.so')
    assert.equal(crypto.createHash('md5').update(packaged.subarray(1824,4640)).digest('hex'),'58405d5e55a0c65bd5d59cbf36c58736')
    const patched=Buffer.from(packaged);patched[0x4b4]^=1
    for(const bytes of [packaged,patched]){
      fs.writeFileSync(module,bytes);fs.writeFileSync(maps,line(lib)+line(module))
      result=run();assert.equal(result.status,0,result.stderr)
      assert.equal(result.stdout.trim(),`FALCON=${md5}\nMODULE=verified`)
    }
    fs.writeFileSync(module,packaged);fs.writeFileSync(maps,line(lib)+line(module)+line(module,fs.statSync(module).ino,' (deleted)'))
    result=run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/MODULE=verified/)
    fs.unlinkSync(module);result=run();assert.notEqual(result.status,0)
    const corrupted=Buffer.from(packaged);corrupted[0xa5c]^=1
    fs.writeFileSync(module,corrupted);fs.writeFileSync(maps,line(lib)+line(module))
    result=run();assert.notEqual(result.status,0);assert.match(result.stdout,/MODULE=unknown/)
    for(const source of ['/var/minis/shared/PenScheduler-110/devices/p/before/b/libs/libjsapi_fpsctl_711963901.so','/var/minis/shared/PenScheduler-110/devices/x/before/b/libs/libjsapi_fpsctl_449662512.so']){
      if(!fs.existsSync(source))continue
      fs.copyFileSync(source,module);fs.writeFileSync(maps,line(lib)+line(module))
      result=run();assert.equal(result.status,0,result.stderr)
    }
    const rates=path.join(d,'lib/libjsapi_fpsctl_rates117_321.so')
    const ratesBytes=fs.readFileSync('src/libs/arm64/libjsapi_fpsctl_rates117.so')
    fs.writeFileSync(module,packaged);fs.writeFileSync(rates,ratesBytes);fs.writeFileSync(maps,line(lib)+line(module)+line(rates))
    result=run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/MODULE=verified/)
    const brokenRates=Buffer.from(ratesBytes);brokenRates[0xadc]^=1;fs.writeFileSync(rates,brokenRates)
    result=run();assert.notEqual(result.status,0);assert.match(result.stdout,/MODULE=unknown/)
    fs.unlinkSync(rates)
    console.log('PASS old+new rate modules coexist under exact code identities; altered new code rejected')
    console.log('PASS actual identity shell: maps/inodes, replaced/deleted Falcon, stale modules; shipped/SONAME-patched accepted, changed code denied')
  }finally{fs.rmSync(d,{recursive:true,force:true})}
}

const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),cp=require('node:child_process')
const read=p=>fs.readFileSync(p,'utf8')
const source=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(name=>read(`view/${name}.js`)).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'const root=').replace('/*HOLD_SOURCE*/null',JSON.stringify(read('view/hold.sh')))
const fixture=fs.mkdtempSync('/tmp/penscheduler-')
const d='/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data', hook=fixture+'/userdisk/skip_re/skip_login.sh', logs=fixture+'/userdata/applog'
for(const dir of [fixture+d,logs,fixture+'/userdisk/skip_re',fixture+'/bin'])fs.mkdirSync(dir,{recursive:true})
// Attribute operations belong to the validated startup transaction and stay synthetic.
fs.writeFileSync(fixture+'/bin/lsattr','#!/bin/sh\nprintf \'%s %s\\n\' ----i---------e------- "$2"\n',{mode:0o755})
fs.writeFileSync(fixture+'/bin/chattr','#!/bin/sh\n[ "$2" = "'+hook+'" ] || [ "$2" = "'+hook+'.real" ] || exit 1\nprintf \'%s\\n\' "$1" >> "'+fixture+'/attrs"\n',{mode:0o755})
const tick=()=>new Promise(r=>setImmediate(r))
const trace=[],calls=[],levels=[]
let denied=false, fail=false, hide=false, device, post=0
async function execute(cmd){
  // Startup bounds each bridge command; emulate its quoted inner command.
  const bounded=cmd.match(/^timeout -k 1 \d+ sh -c '([\s\S]*)'$/)
  if(bounded)cmd=bounded[1].split("'\\''").join("'")
  calls.push(cmd)
  if(cmd.startsWith('curl -s -m 3 ')){
    const n=+cmd.match(/"value":"(\d+)"/)[1];levels.push(n)
    if(hide && n===10)device.onHide()
    return fail?'no handler':'{"ret": 0}'
  }
  if(cmd.includes('api/announcement'))return '{"text":"公告","updated_at":"2026-12-13 11:00"}'
  if(cmd.includes('api/upload')){post++;trace.push(JSON.parse(read(fixture+d+'/upload.json')));return '{"ok":true,"id":"123"}\n200'}
  if(cmd.startsWith('get_pcba_version'))return 'RK3562_Y02_V0'
  if(cmd.startsWith('cat /etc/'))return '{"screen":{"width":936,"height":280,"direction":270}}'
  if(cmd.startsWith('head -1 /sys/'))return '280x936'
  if(cmd.startsWith('for i in 0'))return 'C0=1008000\nC2=1400000\ncapacity=85\ncurrent_now=-305000'
  if(cmd.includes('setsid /bin/sh') && cmd.includes('confirmed(){') && !cmd.includes('HOLD108'))return denied?'':'STARTED'
  const startupAttrs=cmd.includes('restore_i=0; restore_a=0; committed=0') && cmd.includes('line=') && cmd.includes('tag=')
  assert.ok(!/\breboot\b|\bpoweroff\b|\bmount\b|\bkill\b/.test(cmd.includes('HOLD108')?cmd.split("printf %s '")[0]:cmd))
  assert.ok(!/\bchattr\b/.test(cmd)||startupAttrs,'attributes only in validated startup transaction')
  const safe=cmd.replace(/\/user(disk|data)\//g,(_,x)=>fixture+'/user'+x+'/')
  const result=cp.spawnSync('sh',['-c',safe],{encoding:'utf8',cwd:fixture,env:{...process.env,PATH:fixture+'/bin:'+process.env.PATH}})
  return result.stdout.trim().replaceAll(fixture,'')
}
const env={setTimeout,clearTimeout,setInterval,clearInterval,console,$dataDir:d.replace('/data/','//data/')+'/',aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',UPLOAD_SECRET:'test',utf8:String,toHex:String,hmacSha256:()=>'',collectInfo:async()=>({app:{},fps:{}}),require:n=>{if(n==='global')throw Error();return {Shell:{execAsync:async cmd=>({output:await execute(cmd),code:-1})}}},probeFps:async(sh,set,drive)=>{if(!await set(10))return {ok:false};drive(true);if(fail)throw Error();await set(60);return {ok:true,effective:true,ticks10:12,ticks60:36,ratio:3}}}
vm.runInNewContext(source+'\nthis.api={root,readings,readScreen,startup,startupText,setStartup,save,dataPath,nativeSafety}',env)
const {root,readings,readScreen,startup,startupText,setStartup,save,dataPath}=env.api
async function main(){
  assert.equal(dataPath(),d);env.$dataDir='/unknown';assert.equal(dataPath(),'');env.$workspace='/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/b';assert.equal(dataPath(),d);env.$workspace='/userdisk/secondary/miniapp/data/mini_app/pkg/other/b';assert.equal(dataPath(),'');delete env.$workspace;env.$dataDir=d
  for(const [name,value] of [['touch_gain_seen','1'],['touch_gain_mode','0'],['touch_gain_factor','4.7'],['touch-boot.sh','#!/bin/sh\nexit 0\n']]){assert(await save(d,name,value),name);assert.equal(read(fixture+d+'/'+name),value)}
  assert(!await save(d,'unexpected-control','1'));console.log('PASS actual save whitelist: read acknowledgement, disabled choice and factor persist without enabling native feature')
  assert.equal(readScreen('{}').w,936)
  assert.equal(readings('temp=251\nvoltage_now=4300000').b.capacity,'–')
  const p=device=Object.assign(root.data(),root.methods)
  for(const [k,get] of Object.entries(root.computed))Object.defineProperty(p,k,{get})
  await root.mounted.call(p);assert.equal(p.modal,'model');await p.setModel('auto');assert.equal(read(fixture+d+'/model_mode'),'auto');assert.equal(p.modal,'layout');assert(!p.isPortraitV);assert.equal(p.cores.length,2);assert.equal(p.cores[1].id,'2');assert.equal(p.battery.current,-305)
  assert.equal(env.api.nativeSafety().blocked,false);assert.equal(env.api.nativeSafety().cls,'A')
  await p.setLayoutMode('portrait');assert(p.isPortraitV);assert.equal(read(fixture+d+'/layout_mode'),'portrait');p.chooseLayout();await p.setLayoutMode('auto');assert(!p.isPortraitV)
  assert.equal(p.battery.temp,'–');assert.equal(p.battery.capacity,85)
  console.log('PASS first run, layout, rotation, missing battery fields and sparse CPUs')
  await p.pickFps(35);assert.deepEqual(levels,[]);assert.equal(p.fps,30);assert(!fs.existsSync(fixture+d+'/target_fps'))
  await p.pickFps(40);assert.deepEqual(levels,[40]);assert.equal(p.fps,40);assert.equal(read(fixture+d+'/target_fps'),'40');fail=true;await p.pickFps(60);assert.deepEqual(levels,[40,60]);assert.equal(p.fps,40);assert.equal(read(fixture+d+'/target_fps'),'40');p.dismiss();fail=false
  await Promise.all([p.pickFps(10),p.pickFps(50)]);assert.equal(p.fps,50);assert.equal(read(fixture+d+'/target_fps'),'50')
  levels.length=0;await p.doCheckFpsCapability();assert.deepEqual(levels,[10,60,50]);assert(!p.driveOn);assert.equal(p.ratio,'3x');assert.equal(p.title,'帧率调节可用');assert.equal(p.checkState,'yes');p.dismiss()
  levels.length=0;hide=true;await p.doCheckFpsCapability();assert.deepEqual(levels,[10,50]);assert.equal(p.title,'检测未完成');hide=false;p.dismiss();p.onShow()
  console.log('PASS unsupported level, failed request, double tap, probe, background restoration')
  levels.length=0
  await Promise.all(Array.from({length:80},(_,i)=>p.pickFps([10,20,40,60][i%4])))
  assert.deepEqual(levels,[60]);await p.pickFps(60);assert.deepEqual(levels,[60]);assert.equal(p.fps,60)
  const drop=p.pickFps(20);p.onHide();await drop;p.onShow();assert.deepEqual(levels,[60])
  hide=true;await p.pickFps(10);hide=false;assert.equal(read(fixture+d+'/target_fps'),'60');p.onShow()
  p.retired='X3S';levels.length=0;await p.pickFps(30);assert.deepEqual(levels,[]);p.dismiss();p.retired=''
  console.log('PASS 80 taps -> one last value, same level suppressed, hide before and during, retired model blocked')
  assert(await setStartup(d,true,50));assert.equal((await startup(d)).match,'1/1')
  const firstHook=read(hook);assert(await setStartup(d,true,50));assert.equal(read(hook),firstHook)
  assert(await setStartup(d,false,50));assert.equal(read(hook),'#!/bin/sh\n')
  fs.renameSync(hook,hook+'.real');fs.symlinkSync('skip_login.sh.real',hook)
  const initial='#!/bin/sh\n# unrelated third party boot.sh\ntrue'
  fs.writeFileSync(hook,initial);assert.equal((await startup(d)).active,false);assert.equal(read(hook),initial)
  denied=true;assert(!await setStartup(d,true,50));assert.equal(read(hook),initial);denied=false
  for(let i=0;i<3;i++){
    assert(await setStartup(d,true,50));assert.equal((await startup(d)).active,true)
    assert(await setStartup(d,false,50));assert.equal((await startup(d)).active,false)
  }
  assert(fs.lstatSync(hook).isSymbolicLink());assert.equal(read(hook),initial);assert.equal(read(hook).split('# [笔上调度]').length,1)
  const attrs=read(fixture+'/attrs').trim().split('\n');assert(attrs.includes('-i'));assert(attrs.includes('+i'));assert(attrs.every(op=>['-i','+i'].includes(op)))
  fs.appendFileSync(hook,'\n# [笔上调度]\ntrue\n');assert.equal((await startup(d)).match,'0/0')
  console.log('PASS startup read-only, protected file, three cycles, third party preserved, ambiguous marker')
  for(const f of ['YD_PEN_APP.log.0','YD_PEN_APP.log.12','YD_PEN_APP.log.0.1','YD_PEN_APP.log','other.log.1'])fs.writeFileSync(logs+'/'+f,'data')
  assert(!fs.readFileSync('view/core.js','utf8').includes("clean:['"));assert.equal(fs.readdirSync(logs).length,5)
  for(const act of ['reboot','poweroff','reset']){p.askConfirm(act);assert.equal(p.modal,'confirm');p.dismiss();await p.runConfirmed()}
  assert(!calls.some(s=>/\breboot\b|\bpoweroff\b/.test(s)))
  console.log('PASS exact rotation suffix, unrelated logs, power/reset cancellation')
  await p.announcement(false);assert.equal(p.modal,'ann');await p.announcement(false);assert(!fs.existsSync(fixture+d+'/ann_seen'));await p.closeAnnouncement();assert(fs.existsSync(fixture+d+'/ann_seen'))
  const cancel=p.doUploadLog();await tick();p.finishNote(false);await cancel;assert.equal(post,0)
  const send=p.doUploadLog();await tick();assert.equal(p.modal,'note');p.suppText="测试 ' 说明";p.finishNote(true);await send
  assert.equal(trace[0].user_note,"测试 ' 说明");assert.equal(trace[0].fps.probe.ratio,3);assert(!fs.existsSync(fixture+d+'/upload.json'));assert.equal(p.busy,'')
  console.log('PASS explicit announcement ack, upload cancel, note roundtrip, payload cleanup')
  p.onUnload();assert.equal(p.dead,true)
}
main().then(()=>process.exitCode=0).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{device?.onUnload();fs.rmSync(fixture,{recursive:true,force:true})})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {spawnSync} from 'node:child_process'
import {createHmac} from 'node:crypto'
const read=p=>fs.readFileSync(p,'utf8')
const lib=await import('data:text/javascript;base64,'+Buffer.from(read('src/lib/report.js')).toString('base64'))
const legacy=JSON.parse(read('tests/legacy-fields.json'))
const fixtureDir=process.env.PS_TEST_EVIDENCE_DIR||'evidence'
const source=['core','journal','assist','startup','speaker','awake','pen-tip','reset','desktop','page','actions','network','lifecycle'].map(n=>read(`view/${n}.js`)).join('\n').replace(/^import .+$/gm,'').replace(/^export \{ createAssist \}\s*$/gm,'').replace(/^export default/m,'this.page=').replace('__VERSION__','1.0.9')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function test(reject){
 let seen,body,posted,active=false,reads=0,i=0
 const levels=[],errors=[]
 function route(cmd){
   const parsed=spawnSync('sh',['-n'],{input:cmd,encoding:'utf8'})
   if(parsed.status!==0)errors.push(parsed.stderr)
   if(cmd.startsWith('curl -s -m 3 ')){
     levels.push(Number(cmd.match(/"value":"(\d+)"/)[1]));return reject?'no handler':'{"ret":0}'
   }
   if(cmd.includes('events.') && (cmd.startsWith('umask 077;')||cmd.startsWith('[ -f ')))return cmd.startsWith('umask 077;')?'JOURNAL_OK':''
   if(cmd.startsWith('umask 077;')){body=cmd.split("printf %s '")[1].split("' > ")[0];return 'SAVED'}
   if(cmd.includes('/api/upload')){
     const ts=cmd.match(/X-Timestamp: (\d+)/)[1];seen=cmd.includes(createHmac('sha256','fake').update(body+ts).digest('hex'));posted=JSON.parse(body);return '{"ok":true,"id":"test"}\n200'
   }
   if(cmd.startsWith('rm -f '))return ''
   reads++
   if(cmd.includes('pidof miniapp')) return '84'
   if(cmd.includes('/proc/84/stat'))return `84 (miniapp) S 0 0 0 0 0 0 0 0 0 0 ${[100,130,160,250][i++]} 3 0 0 0 0 1 0 80`
   if(cmd.includes('=DT='))return '=DT=\nRockchip Unknown\n=COMPAT=\nrockchip,rk9999\n=OEM=\nSample\n=HWV=\nFUTURE_Atlas9_V4\n=KERNEL=\n5.10.160\n=FB=\n280,936\n=PANEL=\npanel-test\n=MODE=\nmode: "280x936": 60 30000 280 340 342 422 936 1166 1168 1182'
   if(cmd.startsWith('for f in /sys/kernel/debug/dri/'))return 'mode: "280x936": 60 30000\n280x936'
   if(cmd.startsWith('for f in /etc/miniapp/'))return '"width":936\n"height":280\n"direction":270\nTARGET=50\nMOUNT=0'
   if(cmd.includes('/cpu/present')&&!cmd.includes('FRAME_THREADS'))return 'FUTURE_Atlas9_V4\nOK=1\nCPU=0-3\nMAX=1800000\nFALCON=1\nDBG=1'
   if(cmd.includes('FW1='))return 'FW1=1.2.3\nFW2=Linux\nFW3=5.10.160\nMEMFREE=1234\nSWAP=0\nAPP_COUNT=12\nINIT_VER=31'
   if(cmd.includes('FRAME_THREADS'))return 'THREADS=42\nFRAME_THREADS=3\nFALCON=1\nMALI=0\nWLD=0\nHAS_DRM_FD=1\nCURFREQ=900000\nGPU_FREQ=320000000\nTEMP=42000'
   if(cmd.includes('PATHF='))return 'PATHF=/usr/lib/libfalcon.so\nSIZE=10559696\nfps_max\nChoreographer\nsetRenderConfig\nRC=0'
   if(cmd.includes('echo OK='))return 'OK=1\nPP=1\nCU=1'
   return ''
 }
 const env={...lib,require:()=>({Shell:{execAsync:async cmd=>({output:route(cmd)})}}),UPLOAD_SECRET:'fake',aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'',statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',console,setInterval,clearInterval,setTimeout,clearTimeout}
 vm.runInNewContext(source+'\nthis.initialize=initNativeSafety;this.safety=nativeSafety',env)
 await env.initialize('RK3562_Y02_V0')
 assert.equal(env.safety().blocked,false)
 const p=Object.assign(env.page.data(),env.page.methods,{_jobs:{},dir:'/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data',ready:true,startupScreen:false,fps:50,autoClass:'A'})
 try{
 const pending=p.doUploadLog()
 for(let n=0;n<350&&p.modal!=='note';n++)await sleep(30)
 assert.equal(p.modal,'note');assert(!posted);assert.equal(p.driveOn,false)
 p.finishNote(true);await pending
 assert.deepEqual(errors,[]);assert(seen);assert.equal(posted.hardware.board,'FUTURE_Atlas9_V4');assert.equal(posted.system.firmware,'1.2.3 | Linux');assert.equal(posted.system.mem_available_kb,1234);assert.equal(posted.app.gpu_cur_freq,320000000);assert.equal(posted.engine.falcon_size,10559696);assert.equal(posted.engine.has_setrender_route,true)
 assert.deepEqual(levels,[10,60,50]);assert.equal(posted.fps.probe.ok,true)
 assert.equal(posted.fps.probe.ratio,3);assert.equal(posted.fps.probe.effective,!reject)
 assert.equal(posted.engine.setrender_ok,!reject);assert.equal(posted.fps.restore_accepted,!reject)
 if(reject)assert.equal(posted.fps.probe.referenceOnly,true)
 const absent=legacy.filter(key=>{const [g,k]=key.split('.');return !(k in posted[g])})
 console.log('PASS',reject?'rejected':'accepted','levels',levels.join(' -> '),'read calls',reads,'legacy keys',legacy.length-absent.length+'/'+legacy.length,'unmatched',absent.join(','))
 assert.deepEqual(absent,['engine.listen_ports','engine.miniapp_fds','engine.sockets','engine.sockets2','system.bootargs'])
 if(process.argv.includes('--fixture')){fs.mkdirSync(fixtureDir,{recursive:true});fs.writeFileSync(fixtureDir+(reject?'/rejected.json':'/synthetic.json'),body)}
 } finally{p.onUnload()}
}
await test(false);await test(true)

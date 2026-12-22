import fs from 'node:fs'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
const source=fs.readFileSync('src/lib/report.js','utf8'),lib=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const h='a'.repeat(64),script=`#!/bin/sh\necho private@example.com\necho token=PRIVATE`;
const raw=`ENHANCEMENT115=1
@GROUP=identity
RK3562_Y02-1_V0
5.10.160
rockchip,rk3562-y02-1-v10 rockchip,rk3562
@GROUP=app
sleep_mode=1
pen_tip_mode=0
sleep_seen=1
awake-boot.sh=executable
pen-tip-boot.sh=missing
@RECEIPT=power/service.status
PSAW113 b47e22dc-f783-4e9f-b9f5-726154d2bcd0 123 555 1 2 1 2 protected
@RECEIPT=awake-boot.log
1 {"ok":false,"reason":"idle-daemon-missing-ambiguous-or-paused"}
@GROUP=screen
PATH=/tmp/.screen_state
screen_on=0
PATH=/sys/kernel/gsensor/wake_enable
0
@GROUP=input
I: Bus=0000
N: Name="led_control"
H: Handlers=event3
B: EV=3
B: KEY=40 0 0
DAEMON=123
123 (input-event-dae) S ${Array.from({length:19},(_,i)=>i===18?'12345':'0').join(' ')}
/usr/bin/input-event-daemon
FD=/dev/input/event3
@GROUP=mounts
31 15 179:11 /script /usr/bin/system_sleep_wakeup rw - ext4 /dev/data rw
@SCRIPT=sleep
${script.length}
${h}  /usr/bin/system_sleep_wakeup
${script}
@SCRIPT=config
40
${h}  /etc/input-event-daemon.conf
[Idle]
60s = hal-screen off
@SCRIPT=handler
10
${h}  /usr/bin/input-event-handle
#!/bin/sh
@GROUP=awake-status
{"ok":true,"protected":true,"user":true,"profile":"RK3562_Y02-1_V0","service_pid":123,"password":"PRIVATE"}
HELPER_RC=0
@GROUP=awake-probe
{"ok":false,"protected":false,"reason":"foreign-mount"}
HELPER_RC=4
@GROUP=tip-status
{"ok":true,"enabled":false,"available":true,"screen":"off"}
HELPER_RC=0
@GROUP=tip-probe
{"ok":false,"available":false,"reason":"no-dedicated-pen-tip-node"}
HELPER_RC=1
ENHANCEMENT115_END=1
`;
const x=lib.parseEnhancementDiagnostics(raw,{source:'ui_snapshot',sleep:{enabled:true,available:true,state:'已启用',token:'PRIVATE'},pen_tip:{enabled:false}})
assert.equal(lib.parseEnhancementDiagnostics(raw.replace(/\n/g,'\r\n')).complete,true)
assert.equal(x.read_only,true);assert.equal(x.complete,true);assert.equal(x.settings.sleep_mode,true);assert.equal(x.native['awake-probe'].result.reason,'foreign-mount');assert.equal(x.native['awake-probe'].exit_code,4);assert.equal(x.input.daemons[0].state,'S');assert.equal(x.input.daemons[0].start_ticks,12345);assert.equal(x.input.nodes[0].key,'40 0 0');assert.equal(x.scripts.sleep.sha256,h);assert.match(x.scripts.config.text,/60s = hal-screen off/);assert.equal(x.screen['/tmp/.screen_state'],'screen_on=0');assert.doesNotMatch(JSON.stringify(x),/PRIVATE|private@example/);assert.equal(x.ui_snapshot.sleep.enabled,true)
console.log('PASS enhancement parser native refusal reasons/settings/screens/input daemon/capabilities/scripts/hash/UI distinct+redaction')
const partial=lib.parseEnhancementDiagnostics(raw.slice(0,raw.indexOf('@GROUP=awake-status')));assert.equal(partial.complete,false);assert(partial.missing.includes('collection-partial'));
const missing=lib.parseEnhancementDiagnostics(raw.replace(/\{"ok":true,"enabled":false,"available":true,"screen":"off"\}/,'HELPER_MISSING=1'));assert(missing.missing.includes('tip-status-unavailable'))
const command=lib.enhancementDiagnosticsCommand('/userdata/miniapp/data/mini_app/pkg/8001910000000099/data');assert.equal(spawnSync('sh',['-n'],{input:command,encoding:'utf8'}).status,0);assert.doesNotMatch(command,/\b(?:chmod|mkdir|cp|mv|kill|setFps|maintain|getevent|adbd)\b|user-on|user-off|EVIOCGRAB/);assert.match(command,/timeout 2 sh/);assert.match(command,/head -c 49152/);assert.match(command,/awake-status awake-probe tip-status tip-probe/)
assert(!lib.enhancementDiagnosticsCommand('/tmp/invalid;touch LEAK').includes('touch LEAK'));
let calls=0;const out=await lib.collectEnhancementInfo(async()=>{calls++;return raw},'/userdata/miniapp/data/mini_app/pkg/8001910000000099/data',()=>true,2500);assert(out.complete);assert.equal(calls,1)
await lib.collectEnhancementInfo(async()=>{calls++;return raw},'',()=>false);await lib.collectEnhancementInfo(async()=>{calls++;return raw},'',()=>true,100);assert.equal(calls,1)
const failure=await lib.collectEnhancementInfo(async()=>{throw Error('private')},'',()=>true);assert(failure.missing.includes('collector-unavailable'));
assert.equal(lib.parseEnhancementDiagnostics('ENHANCEMENT115_NO_TIMEOUT=1').missing[0],'timeout-tool-unavailable');assert(Buffer.byteLength(JSON.stringify(x))<=65536)
console.log('PASS upload-only bounded command2s/48KiB; cancellation/budget/errors/missing helper/partial report; no writes or ADB collection')
const network=fs.readFileSync('view/network.js','utf8');assert(network.includes('enhancementAdaptation:true'));assert(!fs.readFileSync('view/lifecycle.js','utf8').includes('collectEnhancement'))

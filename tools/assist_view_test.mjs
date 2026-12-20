#!/usr/bin/env node
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import vm from 'node:vm'
const source=(await fs.readFile(new URL('../view/assist.js',import.meta.url),'utf8')).replace('export { createAssist }','')
let createAssist
// Operation polling runs immediately; no wall-clock waits or real device calls.
const deadlines=new Set()
const testTimeout=(fn,ms)=>ms===20000?(deadlines.add(fn),fn):setTimeout(fn,0)
const testClear=id=>{if(!deadlines.delete(id))clearTimeout(id)}
vm.runInNewContext(source+';globalThis.factory=createAssist',{setTimeout:testTimeout,clearTimeout:testClear,Date,globalThis:{set factory(v){createAssist=v}}})
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}}
const connected='PSA1\nconnected\n012345\n7199\nwaiting'
const config={binary:'/data/assist-device',directory:'/data/assist',origin:'https://example.test',ca:'/data/ca.pem'}
const commands=[],states=[]
let response='ENDED'
const a=createAssist({...config,exec:async command=>{commands.push(command);return command.includes(' renew-status ')?'CONFIRMED':command.includes(' start ')?'STARTED':command.includes(' renew ')?'OK':command.includes(' cancel ')?(response='ENDED','OK'):response},changed:s=>states.push(s)})
await a.open();a.close()
assert.equal(commands.length,1);assert.ok(commands[0].includes(' status '));assert.equal(a.state().connected,false)
response='CONNECTING';const generation=a.generate();await flush();assert.equal(a.state().code,'');assert.equal(a.state().pending,true)
response=connected;assert.equal(await generation,true);await a.refresh();assert.equal(a.state().code,'012345');assert.equal(a.state().status,'服务器已连接');assert.equal(a.state().pending,false)
response='PSA1\nconnected\n012345\n7100\npaired';await a.refresh();assert.equal(a.state().status,'开发者已连接')
const n=commands.length;a.close();assert.equal(commands.length,n);assert.equal(a.state().connected,true)
assert.equal(await a.renew(),true);assert.ok(commands.some(c=>c.includes(' renew ')))
assert.equal(await a.cancel(),true);assert.equal(a.state().connected,false);assert.equal(a.state().code,'')
response='PSA1\nconnected\n012345\n8000\npaired';await a.refresh();assert.equal(a.state().connected,false)
assert.throws(()=>createAssist({...config,binary:'/bad;cmd',exec:()=>''}))
assert.throws(()=>createAssist({...config,origin:'http://x',exec:()=>''}))
console.log('PASS assist UI: explicit start, ACK-only code, hide preservation, renew, bounds')

// Server ACK may arrive late; 40 taps must submit one renewal only.
const ack=deferred();let renewRequests=0
const delayed=createAssist({...config,exec:async command=>{
 if(command.includes(' renew-status '))return ack.promise
 if(command.includes(' renew ')){renewRequests++;return 'OK'}
 return connected
}})
await delayed.refresh();const renewal=delayed.renew();await flush()
assert.equal(delayed.state().pending,true)
await Promise.all(Array.from({length:40},()=>delayed.renew()));assert.equal(renewRequests,1)
await delayed.refresh();assert.equal(delayed.state().pending,true);assert.equal(delayed.state().code,'012345')
ack.resolve('CONFIRMED');assert.equal(await renewal,true);assert.equal(delayed.state().pending,false)
console.log('PASS delayed renewal: repeated taps submit once; polling preserves pending')

// A delayed start enqueue must settle BEFORE cancel; late STARTED/status cannot resurrect it.
const start=deferred(), end=deferred();const order=[];let stopped=false
const starting=createAssist({...config,exec:async command=>{
 if(command.includes(' start ')){order.push('start');await start.promise;order.push('started');return 'STARTED'}
 if(command.includes(' cancel ')){order.push('cancel');return 'OK'}
 if(stopped)return 'ENDED'
 if(order.includes('cancel'))return end.promise
 return 'CONNECTING'
}})
const generating=starting.generate();await flush()
const cancelling=starting.cancel();await flush()
assert.equal(starting.state().status,'正在断开');assert.equal(order.includes('cancel'),false)
assert.equal(await starting.cancel(),false);assert.equal(await starting.generate(),false)
start.resolve();await flush();assert.equal(await generating,false);assert.deepEqual(order,['start','started','cancel'])
let settled=false;cancelling.then(()=>{settled=true});await flush();assert.equal(settled,false)
stopped=true;end.resolve('ENDED');assert.equal(await cancelling,true);assert.equal(starting.state().pending,false);assert.equal(starting.state().code,'')
assert.equal(await starting.cancel(),true) // Already ended is idempotent.
console.log('PASS pending generate cancellation: enqueue ordered, real end required, no resurrection')

// A renewal ACK arriving after cancellation cannot overwrite the ended state.
const lateAck=deferred();let revoking=false
const cancelRenew=createAssist({...config,exec:async command=>{
 if(command.includes(' renew-status '))return lateAck.promise
 if(command.includes(' renew '))return 'OK'
 if(command.includes(' cancel ')){revoking=true;return 'OK'}
 return revoking?'ENDED':connected
}})
await cancelRenew.refresh();const lateRenew=cancelRenew.renew();await flush()
assert.equal(await cancelRenew.cancel(),true);lateAck.resolve('CONFIRMED')
assert.equal(await lateRenew,false);assert.equal(cancelRenew.state().connected,false);assert.equal(cancelRenew.state().pending,false)

// Missing/malformed status, enqueue-only OK and timeout are never success.
let finish=false, enqueues=0
const unconfirmed=createAssist({...config,exec:async command=>{
 if(command.includes(' cancel ')){enqueues++;return 'OK'}
 return finish?'ENDED':'MALFORMED'
}})
assert.equal(await unconfirmed.cancel(),false);assert.equal(unconfirmed.state().pending,true)
assert.match(unconfirmed.state().status,/未确认/);assert.equal(enqueues,1)
assert.equal(await unconfirmed.generate(),false)
finish=true;assert.equal(await unconfirmed.cancel(),true);assert.equal(unconfirmed.state().pending,false)
// Startup/cleanup lock exists without PID: retry cancel until control can be delivered.
let attempts=0
const booting=createAssist({...config,exec:async command=>command.includes(' cancel ')?(++attempts<3?'PENDING':'ENDED'):'PENDING'})
assert.equal(await booting.cancel(),true);assert.equal(attempts,3)
console.log('PASS cancellation: renewal races, enqueue-only timeout, retry, startup/cleanup PENDING')

// An unresponsive start bridge times out safely, remains tracked, and can be
// canceled after its eventual reply; timeout alone never authorizes replacement.
const hungStart=deferred();let hungStopped=false
const hung=createAssist({...config,exec:async command=>{
 if(command.includes(' start '))return hungStart.promise
 if(command.includes(' cancel ')){hungStopped=true;return 'OK'}
 return hungStopped?'ENDED':'CONNECTING'
}})
const hungGeneration=hung.generate();await flush()
const hungCancellation=hung.cancel();await flush()
for(const expire of [...deadlines])expire()
assert.equal(await hungGeneration,false);assert.equal(await hungCancellation,false)
assert.match(hung.state().status,/未确认/);assert.equal(await hung.generate(),false)
hungStart.resolve('STARTED');await flush()
assert.equal(await hung.cancel(),true);assert.equal(hung.state().pending,false)
assert.equal(deadlines.size,0)
console.log('PASS stalled start bridge: bounded failure, late enqueue tracked, retry cleanup confirmed')

#!/usr/bin/env node
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import vm from 'node:vm'
const source=(await fs.readFile(new URL('../view/assist.js',import.meta.url),'utf8')).replace('export { createAssist }','')
let createAssist
vm.runInNewContext(source+';globalThis.factory=createAssist',{setTimeout,clearTimeout,globalThis:{set factory(v){createAssist=v}}})
const commands=[],states=[]
let response='ENDED'
const a=createAssist({binary:'/data/assist-device',directory:'/data/assist',origin:'https://example.test',ca:'/data/ca.pem',exec:async command=>{commands.push(command);return command.includes(' renew-status ')?'CONFIRMED':command.includes(' start ')?'STARTED':command.includes(' renew ')||command.includes(' cancel ')?'OK':response},changed:s=>states.push(s)})
await a.open();a.close()
assert.equal(commands.length,1);assert.ok(commands[0].includes(' status '));assert.equal(a.state().connected,false)
response='CONNECTING';const generation=a.generate();await new Promise(resolve=>setImmediate(resolve));assert.equal(a.state().code,'');assert.equal(a.state().pending,true)
response='PSA1\nconnected\n012345\n7199\nwaiting';assert.equal(await generation,true);await a.refresh();assert.equal(a.state().code,'012345');assert.equal(a.state().status,'服务器已连接');assert.equal(a.state().pending,false)
response='PSA1\nconnected\n012345\n7100\npaired';await a.refresh();assert.equal(a.state().status,'开发者已连接')
const n=commands.length;a.close();assert.equal(commands.length,n);assert.equal(a.state().connected,true)
await a.renew();assert.ok(commands.some(c=>c.includes(' renew ')))
await a.cancel();assert.equal(a.state().connected,false);assert.equal(a.state().code,'')
response='PSA1\nconnected\n012345\n8000\npaired';await a.refresh();assert.equal(a.state().connected,false)
assert.throws(()=>createAssist({binary:'/bad;cmd',directory:'/data/x',origin:'https://x',exec:()=>''}))
assert.throws(()=>createAssist({binary:'/data/x',directory:'/data/x',origin:'http://x',exec:()=>''}))
console.log('PASS assist UI API: explicit start, ACK-only digits, hide preservation, renew/cancel, bounds')

// Server ACK may arrive late; 40 taps must submit one renewal only.
let releaseAck, renewRequests=0;
const delayed=createAssist({binary:'/data/helper',directory:'/data/assist',origin:'https://example.test',exec:async command=>{
 if(command.includes(' renew-status '))return new Promise(resolve=>{releaseAck=resolve});
 if(command.includes(' renew ')){renewRequests++;return 'OK'}
 return 'PSA1\nconnected\n112233\n7200\npaired';
}});
await delayed.refresh();
const renewal=delayed.renew();
await new Promise(resolve=>setImmediate(resolve));
assert.equal(delayed.state().pending,true);
await Promise.all(Array.from({length:40},()=>delayed.renew()));
assert.equal(renewRequests,1);
await delayed.refresh();assert.equal(delayed.state().pending,true);assert.equal(delayed.state().code,'112233');
releaseAck('CONFIRMED');assert.equal(await renewal,true);
assert.equal(delayed.state().pending,false);assert.equal(delayed.state().code,'112233');
console.log('PASS delayed renewal ACK: forty repeated taps -> one request; code stable; pending survives polling');

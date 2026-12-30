import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,writeFileSync,mkdirSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
const source=readFileSync(new URL('../src/lib/evidence.js',import.meta.url),'utf8')
const {collectEvidenceInfo,fitEvidenceUpload}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const dir='/userdata/miniapp/data/mini_app/pkg/8001910000000099/data'
const name=c=>/^# E116:([a-z0-9_-]+)/.exec(c)[1]
const frame=(n,s)=>`E116_BEGIN:${n}\n${s}\n\nE116_RC=0\nE116_END:${n}`
const commands={}
await collectEvidenceInfo(async c=>{commands[name(c)]=c;return frame(name(c),name(c).startsWith('file')?'E116_FILE\nSTATUS=missing':'OK')},dir)
let count=0
const check=(title,fn)=>{fn();console.log('ok '+(++count)+' '+title)}
const root=mkdtempSync(join(tmpdir(),'evidence-privacy117-'))
const put=(p,s)=>{mkdirSync(join(p,'..'),{recursive:true});writeFileSync(p,s)}
const shell=c=>execFileSync('/bin/sh',['-c',c],{encoding:'utf8',maxBuffer:500000})
try{
 const device=join(root,'event0/device'),dt=join(root,'dt/touch'),driver=join(root,'drivers/goodix')
 mkdirSync(device,{recursive:true});mkdirSync(dt,{recursive:true});mkdirSync(driver,{recursive:true})
 const leaks=['f0:9a:31:b7:82:6c','867530912345678','FX116A7C31','SN116D592','PRIVATE_SYMLINK_2E17']
 put(join(root,'devices'),'I: Bus=0018 Vendor=1234 Product=5678 Version=0001\nN: Name="Goodix Touch"\nU: Uniq='+leaks[0]+'\nP: Phys='+leaks[1]+'\nS: Sysfs=/devices/'+leaks[2]+'\nB: EV=000000000000000001\nH: Handlers=event0\n')
 put(join(device,'name'),'Goodix Touch\n');put(join(device,'modalias'),'input:b0018v1234p5678\n')
 put(join(device,'properties'),'2\n');put(join(device,'capabilities/ev'),'000000000000000001\n')
 put(join(device,'uevent'),'DRIVER=goodix\nMODALIAS=input:b0018v1234p5678\nOF_NAME=touch\nOF_TYPE=touchscreen\nOF_COMPATIBLE_N=1\nMAJOR=13\nMINOR=64\nDEVNAME=input/event0\nSERIAL='+leaks[2]+'\nIMEI='+leaks[1]+'\nSN='+leaks[3]+'\nOTHER='+leaks[0]+'\n')
 symlinkSync(driver,join(device,'driver'));symlinkSync(dt,join(device,'of_node'))
 put(join(dt,'compatible'),Buffer.from('goodix,gt9xx\0'));put(join(dt,'touchscreen-size-x'),Buffer.from([0,0,2,28]))
 const input=()=>shell(commands.input.replaceAll('/proc/bus/input/devices',join(root,'devices')).replaceAll('/sys/class/input/event*/device',join(root,'event*/device')).replaceAll('/sys/firmware/devicetree/base/',join(root,'dt/')))
 check('input excludes Uniq physical paths and non-whitelisted uevent keys',()=>{
  const text=input();for(const value of leaks)assert(!text.includes(value));assert(!text.includes('U: Uniq='))
  for(const value of ['Goodix Touch','input:b0018v1234p5678','DRIVER=goodix','OF_COMPATIBLE_N=1','MAJOR=13','MINOR=64','DEVNAME=input/event0','000000000000000001'])assert(text.includes(value),value)
  assert(text.includes(Buffer.from('goodix,gt9xx\0').toString('base64')))
  assert(text.includes(Buffer.from([0,0,2,28]).toString('base64')))
 })
 check('name modalias and accepted driver keys reject whole labelled identifier values',()=>{
  put(join(device,'name'),'Touch SERIAL='+leaks[2]);put(join(device,'modalias'),'input:IMEI='+leaks[1]);put(join(device,'uevent'),'DRIVER=codec SN='+leaks[3]+'\nMAJOR=13\n')
  const text=input();for(const value of leaks)assert(!text.includes(value));assert(text.includes('PRIVACY_OMITTED=identifier-metadata'));assert(text.includes('MAJOR=13'))
 })
 check('metadata and DT aliases cannot expose private serial targets',()=>{
  put(join(root,'serial-number'),leaks[4]);rmSync(join(device,'name'));symlinkSync(join(root,'serial-number'),join(device,'name'))
  symlinkSync(join(root,'serial-number'),join(dt,'touchscreen-size-y'))
  put(join(dt,'compatible'),Buffer.from('SERIAL='+leaks[2]+'\0'))
  const text=input();for(const value of leaks){assert(!text.includes(value));assert(!text.includes(Buffer.from(value).toString('base64')))}
  assert(text.includes('PRIVACY_OMITTED=unsafe-metadata-path'));assert(text.includes('OF_PROPERTY_RC=1'))
 })
 check('amplifier uevent uses the same whitelist and rejects serial-bearing metadata',()=>{
  const amp=join(root,'i2c/codec0');put(join(amp,'name'),'Codec SERIAL='+leaks[2]);put(join(amp,'modalias'),'i2c:rt5640');put(join(amp,'uevent'),'DRIVER=rt5640\nSERIAL='+leaks[2]+'\nIMEI='+leaks[1]+'\nMODALIAS=i2c:rt5640\nOF_NAME=codec\nDEVNAME=snd/controlC0\n')
  const text=shell(commands.amplifiers.replaceAll('/sys/bus/i2c/devices/*',join(root,'i2c/*')).replaceAll('/sys/bus/platform/devices/*',join(root,'absent/*')).replaceAll('/sys/class/sound/card*',join(root,'absent/card*')))
  for(const value of leaks)assert(!text.includes(value));for(const value of ['DRIVER=rt5640','MODALIAS=i2c:rt5640','OF_NAME=codec','DEVNAME=snd/controlC0'])assert(text.includes(value))
 })
 check('fixed board paths retain model compatible and never glob identifiers',()=>{
  assert(!commands.identity.includes('/board*'));assert(!commands.identity.includes('/*version*'))
  for(const value of ['base/board_version','base/hw_version','/proc/device-tree/model_number'])assert(commands.identity.includes(value))
  assert(Object.values(commands).some(c=>c.includes('/proc/device-tree/model')))
  assert(Object.values(commands).some(c=>c.includes('/proc/device-tree/compatible')))
  assert(!Object.values(commands).some(c=>/f='[^']*\/(?:serial|imei|devicecredential)[^']*'/i.test(c)))
 })
 check('system source symlink to a serial path is rejected before hashing or encoding',()=>{
  const original=join(root,'system_sleep_wakeup');symlinkSync(join(root,'serial-number'),original)
  const command=Object.values(commands).find(c=>/f=.*\/usr\/bin\/system_/.test(c))
  const text=shell(command.replace(/system_(?:\\|'|\s)*sleep_wakeup/g,'system_sleep_wakeup').replaceAll('/usr/bin/system_sleep_wakeup',original))
  assert(text.includes('STATUS=unsafe-path'));assert(!text.includes(leaks[4]));assert(!text.includes('DATA\n'))
 })
 check('original script SERIAL variable binary bytes and volunteered contact remain exact',()=>{
  const bytes=Buffer.concat([Buffer.from('#!/bin/sh\r\nSERIAL="$1"\n# raw technical script\n'),Buffer.from([0,255,128])]),file=join(root,'boot.sh');put(file,bytes)
  const command=Object.values(commands).find(c=>c.includes(dir+'/boot.sh'))
  const text=shell(command.replaceAll(dir+'/boot.sh',file)),b64=/\nDATA\n([\s\S]*?)\nDATA_END\n/.exec(text)[1]
  assert.deepEqual(Buffer.from(b64,'base64'),bytes);assert(text.includes('SHA256='+createHash('sha256').update(bytes).digest('hex')))
  const info={userdata:{notes:'contact@example.com 13800138000 SERIAL=volunteered'},evidence:{collector:'evidence116',files:[],sections:{},complete:true}}
  assert.deepEqual(fitEvidenceUpload(info).userdata,info.userdata)
 })
 check('privacy omission is explicitly incomplete while protocol remains framed',()=>{
  assert(source.includes('PRIVACY_OMITTED=[^\\n]+'))
  for(const command of Object.values(commands))execFileSync('/bin/sh',['-n'],{input:command})
  assert(!/getevent|evtest|udevadm|head[^\n]*\/dev\/input/.test(commands.input))
 })
}finally{rmSync(root,{recursive:true,force:true})}
console.log('passed '+count+' privacy117 tests')

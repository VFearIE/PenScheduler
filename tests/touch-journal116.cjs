const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');const e={};vm.runInNewContext(fs.readFileSync('view/journal.js','utf8')+'\nthis.clean=journalClean;',e);
for(const value of [.1,2.5,4.7,10]){const d=e.clean('setting.change',{setting:'touch_gain_factor',after:value,ok:true});assert.equal(d.setting,'touch_gain_factor');assert.equal(d.after,value)}
for(const value of [0,10.1,2.55,NaN,Infinity,'4.7'])assert.equal(e.clean('setting.change',{setting:'touch_gain_factor',after:value}).after,undefined);
assert.equal(e.clean('setting.change',{setting:'touch_gain',after:true}).after,true);
assert.equal(e.clean('setting.change',{setting:'target_fps',after:2.5}).after,undefined);
console.log('PASS touch preference telemetry retains only bounded decimal factors and booleans; FPS validation unchanged');

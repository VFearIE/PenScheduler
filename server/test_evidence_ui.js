const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const context={};vm.runInNewContext(fs.readFileSync('server/evidence-ui.js','utf8'),context);const api=context.PenLogEvidence;
const original={data:{app:{version:'old'},evidence:{schema_version:1,files:[{path:'/usr/bin/script',raw_base64:'c2FmZQo=',complete:true}],sections:{audio:{status:'complete',text:'amp controls'}}}}};
const summary=api.summary(original);assert.equal(summary.data.evidence.sections.audio.text,'amp controls');assert(!JSON.stringify(summary).includes('c2FmZQo='));assert.equal(original.data.evidence.files[0].raw_base64,'c2FmZQo=');assert.equal(api.formatBytes(1048576),'1.00 MB');console.log('PASS evidence viewer collapses encoded bytes without mutating original download or summaries');

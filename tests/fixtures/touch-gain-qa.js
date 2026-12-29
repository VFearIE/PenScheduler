export default{data(){return {icon:''}},async mounted(){
 const q=s=>"'"+s.replace(/'/g,"'\\''")+"'",shell=async c=>String((await require('bridge').Shell.execAsync(c)).output||'').trim()
 let m,rows=[],error=null,final=null,finalSample=null
 try{
  m=require('touch_gain')
  rows.push(JSON.parse(m.status()));rows.push(JSON.parse(m.sample()))
  rows.push(JSON.parse(m.enable()));rows.push(JSON.parse(m.enable()));rows.push(JSON.parse(m.sample()))
  rows.push(JSON.parse(m.disable()));rows.push(JSON.parse(m.disable()));rows.push(JSON.parse(m.sample()))
 }catch(e){error=String(e&&e.stack||e)}
 finally{
  if(m)try{final=JSON.parse(m.disable());finalSample=JSON.parse(m.sample())}catch(e){error='restore: '+String(e&&e.stack||e)}
  const ok=!error&&final&&final.ok&&!final.enabled&&finalSample&&finalSample.ok&&!finalSample.enabled&&Math.abs(finalSample.ratio-1)<0.000001
  const result={done:true,ok:!!ok,rows,error,final,finalSample}
  try{await shell('printf %s '+q(JSON.stringify(result))+' > /tmp/ps116-touch-gain-test')}finally{try{this.$page.finish()}catch(_){}}
 }
}}

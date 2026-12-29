(function(root){
'use strict';
function formatBytes(n){n=Number(n)||0;return n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB'}
function cleanTree(value){
 if(Array.isArray(value))return value.map(cleanTree);
 if(!value||typeof value!=='object')return value;
 const out={};for(const key of Object.keys(value)){
  if(/^(?:raw_base64|content_base64|base64|data_base64)$/.test(key)&&typeof value[key]==='string')out[key]='[按需下载，'+formatBytes(Math.floor(value[key].replace(/\s/g,'').length*3/4))+']';
  else out[key]=cleanTree(value[key]);
 }return out;
}
function findArtifacts(value,at,out){
 if(!value||typeof value!=='object')return;
 if(!Array.isArray(value)){
  const key=['raw_base64','content_base64','base64','data_base64'].find(k=>typeof value[k]==='string');
  if(key)out.push({at,value,key});
 }
 for(const key of Object.keys(value))if(value[key]&&typeof value[key]==='object')findArtifacts(value[key],at?at+'.'+key:key,out);
}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name.replace(/[\\/\x00-\x1f]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function text(tag,value){const e=document.createElement(tag);e.textContent=value;return e}
function render(container,data,id){
 container.textContent='';const envelope=data&&data.data||data||{},e=envelope.evidence;
 const heading=text('p',e?'增强证据包 · '+formatBytes(new Blob([JSON.stringify(data)]).size):'旧版日志 · 无增强证据包');container.appendChild(heading);
 const actions=document.createElement('div');actions.className='row';const all=text('button','下载完整 JSON');all.onclick=()=>download(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),'PenScheduler-log-'+id+'.json');actions.appendChild(all);
 const raw=text('button','展开原始 JSON');let showing=false;raw.onclick=()=>{showing=!showing;document.getElementById('raw').textContent=JSON.stringify(showing?data:cleanTree(data),null,2);raw.textContent=showing?'收起原始编码':'展开原始 JSON'};actions.appendChild(raw);container.appendChild(actions);
 if(!e)return;
 const sections=e.sections||{};const list=document.createElement('ul');for(const name of Object.keys(sections)){
  const s=sections[name]||{};list.appendChild(text('li',name+' · '+(s.status||((s.complete===true)?'完整':'已采集'))+(s.duration_ms!==undefined?' · '+s.duration_ms+'ms':'')));
 }container.appendChild(list);
 const artifacts=[];findArtifacts(e,'evidence',artifacts);
 if(artifacts.length){container.appendChild(text('h3','原始证据文件（'+artifacts.length+'）'));const rows=document.createElement('div');rows.style.maxHeight='260px';rows.style.overflow='auto';
  for(const a of artifacts){const v=a.value,row=document.createElement('div');row.style.margin='8px 0';const label=v.path||v.name||a.at;row.appendChild(text('p',label+' · '+(v.status||'原始字节')+' · '+formatBytes(v.bytes||v.source_bytes||v.captured_bytes||0)));const btn=text('button','下载原始文件');btn.onclick=async()=>{btn.disabled=true;try{const binary=atob(v[a.key].replace(/\s/g,'')),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);const digest=v.sha256||v.captured_sha256||v.source_sha256;if(digest&&v.complete===true&&root.crypto&&crypto.subtle){const hash=await crypto.subtle.digest('SHA-256',bytes);const hex=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');if(hex!==digest)throw Error('完整性摘要不一致')}download(new Blob([bytes],{type:'application/octet-stream'}),String(label).split('/').pop()||'evidence.bin')}catch(error){row.appendChild(text('p','下载失败：'+error.message))}finally{btn.disabled=false}};row.appendChild(btn);rows.appendChild(row)}container.appendChild(rows);
 }
}
root.PenLogEvidence={render,summary:cleanTree,formatBytes};
})(typeof window!=='undefined'?window:globalThis);

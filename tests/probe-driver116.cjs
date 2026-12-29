const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const Vue=require('aiot-vue-cli/cli-libs/vue/dist/vue.runtime.common.prod.js');
const page=fs.readFileSync('view/page.js','utf8').split('const px =')[0];let tick,cleared=0;
const env={setInterval(fn,ms){assert.equal(ms,16);tick=fn;return 7},clearInterval(id){assert.equal(id,7);cleared++}};
vm.runInNewContext(page+';this.driver=ProbeDriver',env);
(async()=>{
 let parentRenders=0,childRenders=0;
 const child={...env.driver,render(h){childRenders++;return env.driver.render.call(this,h)}};
 const parent=new Vue({data:{driveOn:true},render(h){parentRenders++;return h('div',[this.driveOn?h(child):null])}});
 // Exercise real Vue dependency tracking; patch the platform bridge only.
 Vue.prototype.__patch__=function(old,vnode){if(vnode&&vnode.componentOptions){vnode.componentOptions.Ctor.options};return {}};
 const Child=Vue.extend(child);const c=new Child();c.$mount();const p=new Vue({data:{driveOn:true},render(h){parentRenders++;return h('div',{attrs:{show:this.driveOn}})}});p.$mount();
 const initialParent=parentRenders;for(let i=0;i<30;i++){tick();await Vue.nextTick()}
 assert.equal(parentRenders,initialParent);assert.equal(childRenders,31);c.$destroy();assert.equal(cleared,1);
 console.log('PASS Vue '+Vue.version+': 30 child redraws cause zero parent renders; timer released on destroy');
})().catch(e=>{console.error(e);process.exitCode=1});

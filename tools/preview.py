from pathlib import Path as P
import json,base64,re,os
os.chdir(P(__file__).resolve().parents[1])
html=P('view/template.html').read_text().split('<template>')[1].split('</template>')[0].replace('<image ','<img ').replace('</image>','').replace('<text ','<span ').replace('</text>','</span>')
html=html.replace('class="name">笔上调度','class="name">笔上调度{{ sw > 340 ? " · 演示" : "" }}').replace('class="rail"','class="rail" :class="isPortraitV?\'vertical\':\'horizontal\'"')
css=P('src/pages/index/index.less').read_text()
code='\n'.join(P('view/'+s+'.js').read_text() for s in ['core','startup','page','actions','network','lifecycle'])
core=code[code.index('const APP_VERSION'):code.index('// Bridge')]+code[code.index('function readings'):code.index('function sizeText')]
# 仅复用机型识别与分类，预览不引入设备接口。
core+=code[code.index('const MODEL_MODES'):code.index('function fpsctl()')]
core+="\nconst MOTION_SAMPLE='',sh=async()=>'',parseMotionSample=()=>({rate:'',stats:'离线预览'})\n"
code=core+code[code.index('const px ='):code.index('        async monitor()')]+code[code.index('        // selectedFps'):code.index('        stopDrive()')]+code[code.index('        askConfirm('):code.index('        runConfirmed()')]
code=code.replace('export default','const root=').replace('__VERSION__',json.loads(P('package.json').read_text())['version'])
vue=P('node_modules/vue/dist/vue.global.prod.js').read_text()
icon=base64.b64encode(P('images/about_icon.png').read_bytes()).decode()
preview='''<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>笔上调度 · 离线交互演示</title><style>
*{box-sizing:border-box}body{margin:0;background:#edf2f9;font:14px/1.25 system-ui,sans-serif}div,scroller{display:flex;flex-direction:column;flex-shrink:0}span{display:block}scroller{display:block;overflow:auto;scrollbar-width:none}.strip{width:max-content}.horizontal{overflow-y:hidden}.vertical{overflow-x:hidden}.btn,.chip,.choice,.feature,.input{cursor:pointer;user-select:none}.btn:active,.chip:active,.feature:active{transform:scale(.97)}.mask{z-index:5}.body{overflow-wrap:anywhere}.desc{white-space:pre-wrap}
'''+css+'''\n@media(prefers-reduced-motion:reduce){*{transition:none!important}}@media(max-width:320px){.name,.readout{font-size:11px}.brand{display:none}.divider{margin:0 4px}}
</style><div id="root"></div><script>'''+vue+'''</script><script>
const aboutIconImg='data:image/png;base64,'''+icon+'''',save=async()=>true,smoothPolicy=async()=>true,setStartup=async()=>true,setLevel=async()=>new Promise(r=>setTimeout(()=>r(true),420))
'''+code+'''
        async readStartup(){this.persistent=false},async recoverHold(){},
        runConfirmed(){this.info('演示模式','未执行任何设备操作。')},
        togglePersist(){this.persistent=!this.persistent;this.persistState=this.persistent?'已开启':'已关闭'},
        refresh(){this.run('refresh',async()=>{})},
        openSupplementIME(){this.imeHint='演示模式'},finishNote(){this.dismiss()},
        doUploadLog(){this.show('note','补充说明')},
        announcement(){this.annText='离线演示，无网络请求。数值仅供预览。';this.show('ann','公告')},closeAnnouncement(){this.dismiss()},
        doCheckFpsCapability(){this.stage='8%';this.show('wait','演示检测流程','演示数据，未操作设备。');this.later('bar',()=>this.stage='56%',200);this.later('done',()=>{const yes=this.checkState!=='yes';this.checkState=yes?'yes':'no';this.t10=yes?68:100;this.t60=yes?256:96;this.ratio=yes?'3.76x':'0.96x';this.show('result',yes?'帧率调节可用':'帧率调节不可用',yes?'示例数据。再次检测可预览不可用状态。':'示例数据。调帧未确认，负载比仅供参考。')},1100)},
        reflow(w,h){this.sw=w;this.sh=h;this.autoPortrait=h>w*1.2;this.applyLayout(this.layoutMode)}
    },
    mounted(){
        this._jobs={};this.ready=true;this.appliedFps=this.savedFps=this.fps=60;this.togglePersist();this.logSizeText='4.7 MB';this.reflow(innerWidth,innerHeight)
        this.autoClass=detectModel('RK3562_Melon_V0');this.applyModel('auto')
        this.gpuMHz='600';this.cores=Array.from({length:4},(_,id)=>({id,ghz:'1.80'}));this.battery={capacity:84,temp:25,voltage:'4.36',current:-321}
        addEventListener('resize',()=>this.reflow(innerWidth,innerHeight));for(let i=0;i<5;i++)this.later('step'+i,()=>this.shown=i+1,50+i*52)
        const rail=document.querySelector('.rail');rail.addEventListener('wheel',e=>{if(!this.isPortraitV)rail.scrollLeft+=e.deltaY})
    }
};root.template='''+json.dumps(html,ensure_ascii=False)+''';window.panel=Vue.createApp(root).mount('#root')</script></html>'''
assert 'UPLOAD_SECRET' not in preview and 'execAsync' not in preview
P('preview.html').write_text(preview)

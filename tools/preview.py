from pathlib import Path as P
import json,base64,re,os
os.chdir(P(__file__).resolve().parents[1])
html=P('view/template.html').read_text().split('<template>')[1].split('</template>')[0].replace('<image ','<img ').replace('</image>','').replace('<text ','<span ').replace('</text>','</span>')
html=html.replace('class="name">笔上调度','class="name">笔上调度{{ sw > 340 ? " · 演示" : "" }}').replace('class="rail"','class="rail" :class="isPortraitV?\'vertical\':\'horizontal\'"')
css=P('src/pages/index/index.less').read_text()
code='\n'.join(P('view/'+s+'.js').read_text() for s in ['core','startup','page','actions','network','lifecycle'])
core=code[code.index('const APP_VERSION'):code.index('// Bridge')]+code[code.index('function readings'):code.index('// Count completed output')]
# 仅复用机型识别与分类，预览不引入设备接口。
core+=code[code.index('const MODEL_MODES'):code.index('function fpsctl()')]
core+="\nconst MOTION_SAMPLE='',sh=async()=>'',parseMotionSample=()=>({rate:'',stats:'离线预览'})\n"
code=core+code[code.index('const px ='):code.index('        async monitor()')]+code[code.index('        // selectedFps'):code.index('        stopDrive()')]+code[code.index('        askConfirm('):code.index('        runConfirmed()')]
code=code.replace('export default','const root=').replace('__VERSION__',json.loads(P('package.json').read_text())['version'])
vue=P('node_modules/vue/dist/vue.global.prod.js').read_text()
extras=';'.join('const '+name+'='+json.dumps('data:image/png;base64,'+base64.b64encode(P(path).read_bytes()).decode()) for name,path in [('sleepSunOnImg','images/sleep-moon-on.png'),('sleepSunOffImg','images/sleep-moon-off.png'),('enhancementChevronImg','images/enhancement-chevron.png'),('penTipOffImg','images/pen-tip-off.png'),('penTipOnImg','images/pen-tip-on.png'),('touchGainOffImg','images/touch-gain-off.png'),('touchGainOnImg','images/touch-gain-on.png'),('statusTouchOffImg','images/status-touch-off.png'),('statusTouchOnImg','images/status-touch-on.png')])+';'
icon=base64.b64encode(P('images/about_icon.png').read_bytes()).decode()
preview='''<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>笔上调度 · 离线交互演示</title><style>
*{box-sizing:border-box}body{margin:0;background:#edf2f9;font:14px/1.25 system-ui,sans-serif}div,scroller{display:flex;flex-direction:column;flex-shrink:0}span{display:block}scroller{display:block;overflow:auto;scrollbar-width:none}.strip{width:max-content}.horizontal{overflow-y:hidden}.vertical{overflow-x:hidden}.btn,.chip,.choice,.feature,.input,.silentSwitch{cursor:pointer;user-select:none}.btn:active,.chip:active,.feature:active{transform:scale(.97)}.mask{z-index:5}.body{overflow-wrap:anywhere}.desc{white-space:pre-wrap}
'''+css+'''\n@media(prefers-reduced-motion:reduce){*{transition:none!important}}@media(max-width:320px){.name,.readout{font-size:11px}.brand{display:none}.divider{margin:0 4px}}
</style><div id="root"></div><script>'''+vue+'''</script><script>
const speakerMutedImg='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAJAAAACQCAYAAADnRuK4AAAC3ElEQVR4nO3cQVLcMBBA0SaVNbfgVJyPU+UWuUCyYaooGDPYVkst+b09Zkr60wjsIQIAAAAAAAAAAAAAAAAAAAAA4JC3v3/+jX4Nlf0a/QIqE89jAtognp/5PfoFVCOcfUygD8Szn4DeiecYAYV4zrj0GUg45112AomnjUsGJJ52LheQeNq6zBlIODkuMYHEk2f5gMSTa+mAxJNvyTOQcPpZbgKJp6+lAhJPf8sEJJ4xpj8DCWesqSeQeMabNiDx1DBlQOKpY6ozkHDqmWYCiaemKQIST11TBLSizDdFzzfcU+bFV5kcr88vTdfp47rMdO170ibQKvG09nldWq5T5rW3pAQknvu21qXFemVe+zvNAxLPfY/W5cy6ZV77EYfoTn5yHjmy0T/5msyzkIA6ah3R6HgiBNRdq4gqxBMhoCF6bGyP7xEhoGEebfB3E+bR9OkVT4SAhjoSUaV4IgQ03J6IqsUTMdnjHFdV+W9rJlABLSbHiOkTIaAyzgQwKp4IAZVyJISR8UQIqJw9QYyOJ0JAnCSgYlrfC8smoEKy7sZnElARmc8DZRJQAZlPJGYT0ARen1+eKvzGdY+ABttzf+vMHfwsAhroyM3RahEJaJAzd9YrRSSgAXpscK+IBNRZq2eZsz7lsZeAOmr9IHyFiJoHVPXXzdGyPkUxOqKUCSSirx6tSebzQFN+sFBEX22tSeYTidn7MMUmj75hONO/YFnm37uw7baxGRucee17pphAEWOnkB/H26aZQDaxpmkCiqh9V/qqpgroRkR1TBlQhIiqmDagCBFVMHVAEc5Fo00f0I2IxlgmoAgRjbBUQBEi6m25gCKci3paMqAbEeVbOqAIEWVbPqAIEWW6REARzkVZLhPQjYjaulxAESJq6ZIBRYiolcsGFOFc1MKlA7oR0XECeieiYwT0gYj2E9AnzkX7CGiDiGhi9KdiAQAAAAAAAAAAAAAAAAAAABjoP1VuWVCLWTHHAAAAAElFTkSuQmCC',speakerOpenImg='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAJAAAACQCAYAAADnRuK4AAADN0lEQVR4nO3dXW7bMBBF4XHRNWQF2f+KvAJvQn0JA6GwJMqcITmX53sq0EAVhdMx5Z/YDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA+8nxt2+hzmNmf0ScwM+K5RkAHiKfO39EnMBvCuYcJtKMSz/O1bb3WQkA/lOLZ/zl6XQRkOvEciVzf0gH1HPU9nK0lap3LBqQUTq2INS8ZkGo831+Px9XPeK99uYBU4ym+vx6Pq5A8r8EyAantd670imiJgFYKZ69HRPIBrRpPUbMvaiEdUOZ4PM/9LKLWf0cyoOz7nXLuGSKSCyhzOO/Mvh6pgGa/2DXercFrokZMIZmAVOO58/c1vCNKH1D2/c5e9B1ThNQBqYSz1+O5G88plDYgxXiK0RHdkTIg5XiKnq9ntRw7VUBK+50a0RF5TKE0Aa0Uzt6ojXXt9U4R0KrxFJEvRbQGmiIgzHuLH/q5sNUnRy/P17ZFBFZz3LAJRDz+oqZQy3FDAiKe/kZdc/eAiCfWbHshNtEws+MwrwYCAQkZMf0JKKGZHsYICE0ICE0ICL8+2UgTUFKf3jV5IyA0ISA0ISA0ISA0ISA0ISA0ISA0ISA0ISA0ISA0IaCkjl6y6P1WDwLCr0+iJCA0ISA0IaCEZvrkCwEJGfFeaQKCmX1+V+ce0EyfGFA008OXWdAEIqL+Rl3zsIcwIvIXNX1ajhv66128IpptbM9m5G/tYBOdxKz/iVIEtPrD4Vk8rddmmW/rWTWiUZOn9nqnCcis7vtAlVzFM3r6mCULqFghouh4vI6dMiAz7Yh6xMOX7ppmRKPjuXv81AGZae2LZr1VP5M+oEIhoqs1zDZ9zIQCMtONyGvKRjyfJBWQmUZEe7OvRy4gs/z7onLunmuIejZbMqBCISIPkS+FSAdkljsiD9F3dvIBma0bUY/nlJYIyCz/vuiuXi+FLBNQoR5RzffKel6D5QIy042oZr/jvfYlAzLTjehMxJqXDchMb190tpaodS4dUKEU0TuR6yOgHyoR7dfRY8JKXDRP7zaiKnFFYAL9R21fFI2ADhARXGR8lyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACc/AMm9q/LOgzvPAAAAABJRU5ErkJggg==';const aboutIconImg='data:image/png;base64,'''+icon+'''',save=async()=>true,smoothPolicy=async()=>true,setStartup=async()=>true,setLevel=async()=>new Promise(r=>setTimeout(()=>r(true),420))
'''+extras+code+'''
        async readStartup(){},async recoverHold(){},
        async readSleep(){this.sleepAvailable=true;this.sleepNativeStatus={ok:true,protected:this.sleepEnabled,user:this.sleepEnabled,assist:false};this.sleepState=this.sleepEnabled?'已启用':'已关闭'},
        async updateSleep(next){this.sleepEnabled=next;this.sleepNativeStatus={ok:true,protected:next,user:next,assist:false};this.sleepState=next?'已启用':'已关闭';this.sleepAvailable=true;return true},
        showSilentInfo(){this.silentInfoLeft=3;this._silentInfoDue=Date.now()+3000;this.show('silentInfo','无声模式');const tick=()=>{if(this.modal!=='silentInfo')return;this.silentInfoLeft=Math.max(0,Math.ceil((this._silentInfoDue-Date.now())/1000));if(this.silentInfoLeft)this.later('silentInfoTimer',tick,100)};this.later('silentInfoTimer',tick,100)},
        async closeSilentInfo(){if(this.silentInfoLeft||Date.now()<this._silentInfoDue)return;this.silentSeen=true;this.dismiss()},
        toggleSilent(){if(!this.available())return;if(!this.silentSeen)return this.showSilentInfo();this.silent=!this.silent;this.silentState=this.silent?'已启用':'已关闭'},
        runConfirmed(){if(this.modal!=='confirm')return;if(this.action==='reset'&&(this.resetLeft>0||Date.now()<this._resetDue))return;const a=this.action;this.dismiss();if(a==='reset'){this._resetAuthorized=true;this.show('resetFailed','全部还原未完成','演示状态：可直接重试，未执行设备操作。')}else this.info('演示模式','未执行任何设备操作。')},
        retryReset(){if(this.modal!=='resetFailed'||!this._resetAuthorized)return;this.show('resetFailed','全部还原未完成','演示重试反馈，未执行设备操作。')},
        togglePersist(){this.persistent=!this.persistent;this.persistState=this.persistent?'已开启':'已关闭'},
        refresh(){this.run('refresh',async()=>{})},
        openSupplementIME(){this.imeHint='演示模式'},finishNote(){this.dismiss()},
        doUploadLog(){this.show('note','补充说明')},
        announcement(){this.annText='离线演示，无网络请求。数值仅供预览。';this.show('ann','公告')},closeAnnouncement(){this.dismiss()},
        doCheckFpsCapability(){this.stage='8%';this.show('wait','演示检测流程','演示数据，未操作设备。');this.later('bar',()=>this.stage='56%',200);this.later('done',()=>{const yes=this.checkState!=='yes';this.checkState=yes?'yes':'no';this.t10=yes?68:100;this.t60=yes?256:96;this.ratio=yes?'3.76x':'0.96x';this.show('result',yes?'帧率调节可用':'帧率调节不可用',yes?'示例数据。再次检测可预览不可用状态。':'示例数据。调帧未确认，负载比仅供参考。')},1100)},
        reflow(w,h){this.sw=w;this.sh=h;this.autoPortrait=h>w*1.2;this.applyLayout(this.layoutMode)}
    },
    mounted(){
        this._jobs={};this.startupScreen=false;this.startupPhase='done';this.silentState='已关闭';this.ready=true;this.appliedFps=this.savedFps=this.fps=60;this.togglePersist();this.logSizeText='4.7 MB';this.reflow(innerWidth,innerHeight)
        this.autoClass=detectModel('RK3562_Melon_V0');this.applyModel('auto')
        this.gpuMHz='600';this.cores=Array.from({length:4},(_,id)=>({id,ghz:'1.80'}));this.battery={capacity:84,temp:25,voltage:'4.36',current:-321}
        addEventListener('resize',()=>this.reflow(innerWidth,innerHeight));for(let i=0;i<5;i++)this.later('step'+i,()=>this.shown=i+1,50+i*52)
        const rail=document.querySelector('.rail');rail.addEventListener('wheel',e=>{if(!this.isPortraitV)rail.scrollLeft+=e.deltaY})
    }
};root.template='''+json.dumps(html,ensure_ascii=False)+''';window.panel=Vue.createApp(root).mount('#root')</script></html>'''
assert 'UPLOAD_SECRET' not in preview and 'execAsync' not in preview
P('preview.html').write_text(preview)

        diagnosticEvent(name,data){
            if(typeof journalFor==='function')try{return journalFor(this).event(name,data)}catch(_){}
            return false
        },
        async diagnosticFlush(){
            if(typeof journalFor==='function')try{return await journalFor(this).flush()}catch(_){}
            return false
        },
        hint(text,ms){this.uploadText=text;this.later('hint',()=>{this.uploadText=HINT},ms||6000)},
        async announcement(silent){
            if(!this.ready||this.annLoading||this.pendingFps||this.busy||!this.visible||this.dead||(this.modal && this.modal!=='ann')) return
            const epoch=this.session
            this.annLoading=true;this.annError=''
            if(!silent) this.hint('正在刷新公告…',10000)
            try {
                let raw=''
                for(const ip of ['',RESOLVE]){
                    if(this.dead||this.session!==epoch||this.busy||this.pendingFps)return
                    raw=await sh('curl -fs -m 4 '+ip+' '+HOST+'/api/announcement 2>/dev/null')
                    if(raw && raw!=='000') break
                }
                const j=JSON.parse(raw), stamp=String(j.updated_at||'').slice(0,80)
                if(typeof j.text!=='string') throw Error()
                if(this.dead||this.session!==epoch||this.busy||this.pendingFps)return
                const seen=await load(this.dir,'ann_seen')
                if(this.dead||this.session!==epoch||this.busy||(this.modal && this.modal!=='ann'))return
                this.annText=j.text;this.annTime=stamp
                this.annIsNew=!!(stamp && this.annText && stamp!==seen)
                if(!silent || this.annIsNew) this.show('ann','公告')
                if(!silent) this.hint(HINT)
            } catch(_){if(!silent&&!this.dead&&this.visible&&this.session===epoch){this.annError='公告刷新失败，请检查网络';this.hint(this.annError)}}
            finally {this.annLoading=false}
        },
        async closeAnnouncement(){
            if(this.modal!=='ann'||this.annLoading||this.busy)return
            this.busy='seen'
            try {
                if(this.annIsNew && !await save(this.dir,'ann_seen',this.annTime)) this.hint('未保存已读状态')
                else this.annIsNew=false
                this.dismiss()
            } finally {this.busy=''}
        },
        initEditor(){
            try {
                const GM=require('global').Global
                const gm=this._gm=new GM()
                this._imeHandler=(uuid,data)=>{
                    if(this.dead||this._uuid!==uuid)return
                    this._uuid=null;this._imeOpening=false;this._imeReturnUntil=this.visible?0:Date.now()+1500
                    try {
                        const r=JSON.parse(data)
                        if(r.editConfirmed && this.modal==='note') this.suppText=String(r.text||'').slice(0,200)
                        if(r.editConfirmed && this.modal==='touchGainSettings'&&this._imePurpose==='touchGain'){
                            const factor=parseTouchGainFactor(r.text)
                            if(factor===null)this.touchGainFactorError='请输入0.1～10.0倍，最多一位小数'
                            else{this.touchGainDraftTenths=Math.round(factor*10);this.touchGainFactorError=''}
                        }
                        this._imePurpose=null
                    }catch(_){}
                    // The system editor already closed; closing it again can hide our page.
                    this._imeOverlay=false
                }
                gm.textEditFinished.on(this._imeHandler)
            }catch(_){this._gm=null}
        },
        openSupplementIME(){
            if(this.modal!=='note'||this._uuid)return
            try {
                this._imePurpose='note';this._imeOpening=true;this._imeOverlay=true;this._imeReturnUntil=0
                this._uuid=this._gm.startTextEdit(JSON.stringify({text:this.suppText,placeholder:'补充问题现象、场景、型号或联系方式',autofocus:true,maxlength:200,showCursor:true,cursorColor:'#315da8',cursorSize:3,confirmButtonDisabledOnTextEmpty:false,inputType:'ZhCNPreferred',multiLinesEditVisible:true,capsLockSwitchOn:false,enterButtonText:'确定'}))
                this._imeOpening=false
                if(!this._uuid)this._imeOverlay=false
            }
            catch(_){this._imeOpening=false;this._imeOverlay=false;this.imeHint='输入法不可用'}
        },
        finishNote(send){
            const resolve=this._resolve
            this._resolve=null
            if(resolve){
                if(send){this.show('wait','正在整理日志','正在保存并校验采集结果…');this.uploadProgress(86,94,12)}
                else this.dismiss()
                resolve(send)
            }
        },
        stopUploadProgress(){
            this._uploadProgressRun=(this._uploadProgressRun||0)+1
            this._uploadProgressPhase=null
            if(this._jobs)clearTimeout(this._jobs.uploadProgress)
        },
        uploadProgress(from,to,seconds,message){
            this.stopUploadProgress()
            const run=this._uploadProgressRun,epoch=this.session,started=Date.now()
            this.stage=from+'%';if(message)this.message=message
            this._uploadProgressPhase={from,to}
            const tick=()=>{
                if(this.dead||!this.visible||this.session!==epoch||this.busy!=='upload'||this.modal!=='wait'||this._uploadProgressRun!==run)return
                const fraction=1-Math.exp(-(Date.now()-started)/Math.max(1000,seconds*650))
                this.stage=Math.max(parseFloat(this.stage)||from,Math.min(to-0.2,from+(to-from)*fraction)).toFixed(1)+'%'
                this.later('uploadProgress',tick,500)
            }
            this.later('uploadProgress',tick,500)
        },
        async saveUploadBody(dir,body,active=()=>true){
            if(!/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(String(dir||''))||!active())return false
            if(body.length<=12288)return save(dir,'upload.json',body)
            const temporary=dir+'/upload.json.stage.'+Date.now(),target=dir+'/upload.json'
            const bytes=typeof prepareUploadBytes==='function'?await prepareUploadBytes(body,active):utf8(body)
            const expected=typeof sha256Async==='function'?await sha256Async(bytes,active):toHex(sha256(bytes))
            if(!active())return false
            let committed=false
            try{
                if(await sh('umask 077; [ -d '+quote(dir)+' ] && [ ! -L '+quote(target)+' ] && [ ! -d '+quote(target)+' ] && (set -C; : > '+quote(temporary)+') && echo STAGED')!=='STAGED')return false
                for(let offset=0;offset<body.length;){
                    if(!active())return false
                    let end=Math.min(body.length,offset+16384)
                    if(end<body.length&&body.charCodeAt(end-1)>=0xd800&&body.charCodeAt(end-1)<=0xdbff)end--
                    const piece=body.slice(offset,end)
                    if(await sh('[ -f '+quote(temporary)+' ] && [ ! -L '+quote(temporary)+' ] && printf %s '+quote(piece)+' >> '+quote(temporary)+' && echo APPENDED')!=='APPENDED')return false
                    offset=end;this.stage=Math.max(parseFloat(this.stage)||86,86+Math.floor(offset/body.length*8))+'%'
                }
                if(!active())return false
                const command='[ "$(wc -c < '+quote(temporary)+')" = '+bytes.length+' ] && h=$(sha256sum '+quote(temporary)+') && [ "${h%% *}" = '+quote(expected)+' ] && [ ! -L '+quote(target)+' ] && [ ! -d '+quote(target)+' ] && mv -f '+quote(temporary)+' '+quote(target)+' && echo SAVED'
                committed=await sh(command)==='SAVED'
                if(committed&&!active()){
                    await sh('[ -f '+quote(target)+' ] && [ ! -L '+quote(target)+' ] && h=$(sha256sum '+quote(target)+') && [ "${h%% *}" = '+quote(expected)+' ] && rm -f '+quote(target))
                    return false
                }
                return committed
            }finally{if(!committed)await sh('[ ! -L '+quote(temporary)+' ] && rm -f '+quote(temporary))}
        },
        async send(body,dir,expectedEpoch=this.session){
            const epoch=expectedEpoch
            const live=()=>!this.dead&&this.visible&&this.session===epoch
            if(!live()){
                this.diagnosticEvent('upload.result',{ok:false,stage:'send',reason:'interrupted'})
                this.diagnosticFlush();return
            }
            const totalBytes=body.length*1.1
            const requestSeconds=Math.max(12,Math.min(70,12+Math.ceil(totalBytes/65536)))
            const fallbackSeconds=requestSeconds+4
            const ts=String(Math.floor(Date.now()/1000))
            const sig=typeof hmacSha256Async==='function'?await hmacSha256Async(UPLOAD_SECRET,body+ts,live):toHex(hmacSha256(utf8(UPLOAD_SECRET),utf8(body+ts)))
            if(!live())return
            const args=' -w "\\n%{http_code}" -X POST '+HOST+'/api/upload -H "Content-Type: application/json" -H "X-Signature: '+sig+'" -H "X-Timestamp: '+ts+'" --data-binary @'+dir+'/upload.json 2>/dev/null'
            const started=Date.now()
            let timedOut=false,recorded=false
            const result=(ok,stage,reason,status)=>{
                if(recorded)return
                recorded=true
                this.diagnosticEvent('upload.result',{ok,stage,reason,status,duration_ms:Date.now()-started})
                this.diagnosticFlush()
            }
            this.later('upload',()=>{timedOut=true;result(false,'send','timeout');if(live())this.info('上传超时','尚未确认服务器是否收到日志。')},(requestSeconds+fallbackSeconds+3)*1000)
            try {
                let res=await sh('curl -s --connect-timeout 5 -m '+requestSeconds+args+'; rc=$?; if [ "$rc" = 6 ] || [ "$rc" = 7 ]; then echo; echo DNS; fi')
                if(!timedOut && live() && res.endsWith('000\nDNS')){
                    this.diagnosticEvent('upload.result',{ok:false,stage:'fallback',reason:'network'})
                    res=await sh('curl -s --connect-timeout 5 -m '+fallbackSeconds+' '+RESOLVE+args)
                }
                if(timedOut||!live()){result(false,'send',timedOut?'timeout':'interrupted');return}
                const lines=res.split('\n'), code=lines.pop()
                let j={};try{j=JSON.parse(lines.join('\n'))}catch(_){}
                const status=/^[1-5]\d\d$/.test(code)?Number(code):0
                if(code==='200'&&j.ok===true) {
                    result(true,'response',undefined,status)
                    this.stage='100%';this.stopUploadProgress()
                    const msg='上传成功 · 编号 '+String(j.id||'').slice(0,32)
                    this.dismiss();this.hint(msg,30000)
                }else {
                    result(false,'response',status?'http':'network',status)
                    this.info('上传未完成',code==='413'?'日志超过服务器接收上限，请保留日志并反馈。':code==='429'?'上传频繁，请稍后再试。':'请检查网络连接或稍后重试。')
                }
            }catch(_){result(false,'send','exception');throw Error('upload_failed')}
            finally {clearTimeout(this._jobs.upload)}
        },
        doUploadLog(){return this.run('upload',async()=>{
            const dir=this.dir,epoch=this.session,started=Date.now()
            const deadline=started+75000
            const live=()=>!this.dead&&this.visible&&this.session===epoch
            if(!dir){this.diagnosticEvent('upload.result',{ok:false,stage:'init',reason:'unavailable'});this.info('无法上传','应用数据目录不可用');return}
            this.diagnosticEvent('upload.begin',{stage:'collect'})
            if(typeof journalFor==='function')try{await journalFor(this).init()}catch(_){}
            this.stage='8%';this.show('wait','准备诊断信息','采集适配数据并测试两档负载，请保持屏幕静止。')
            this.uploadProgress(3,22,20,'正在读取机型、固件和当前功能状态…')
            let info=await collectInfo(sh,live,Math.min(deadline,started+22000),{runtime:true,dir,audioAdaptation:true,enhancementAdaptation:true,enhancementSnapshot:{source:'ui_snapshot',sleep:{enabled:this.sleepEnabled,available:this.sleepAvailable,state:this.sleepState},pen_tip:{enabled:this.penTipEnabled,available:this.penTipAvailable,state:this.penTipState}},uiSnapshot:{source:'ui_snapshot',status:this.silentAvailable?(this.silent?'blocked':'ready'):(this.silentState==='暂不支持'?'unsupported':'error'),error:this.silentAvailable?undefined:(this.silentState==='暂不支持'?'unsupported':'command')}})
            if(!live()){this.diagnosticEvent('upload.cancel',{stage:'collect'});this.dismiss();return}
            if(typeof collectEvidenceInfo==='function'){
                this.uploadProgress(22,78,45,'正在采集原厂脚本、音频和输入适配证据…')
                let touchState=null
                try{const m=touchGainModule();if(m)touchState=JSON.parse(String(m.status()))}catch(_){}
                info.evidence=await collectEvidenceInfo(sh,dir,live,deadline-10000,progress=>{
                    if(!live())return
                    const value=Math.max(parseFloat(this.stage)||22,22+Math.floor(progress.completed/Math.max(1,progress.total)*56))
                    const labels={audio:'音频控件与路由',identity:'固件身份',input:'输入节点',screen:'显示与电源状态',runtime:'运行进程与启动链',amplifiers:'扬声器驱动',libraries:'渲染引擎身份','power-context':'电源挂载与归属','power-state':'电源配置与状态','audio-state':'PCM与功放链路',topology:'音频与输入连接','power-topology':'电源硬件连接','touch-layout':'触控引擎结构'}
                    this.uploadProgress(value,Math.min(79,value+5),5,'正在采集 '+(labels[progress.section]||'原始文件')+' · '+progress.completed+'/'+progress.total)
                },{touchState})
                if(!live()){this.diagnosticEvent('upload.cancel',{stage:'collect'});this.dismiss();return}
            }
            info.app.version=APP_VERSION;info.client_time=new Date().toISOString()
            this.uploadProgress(80,86,8,'正在检测两档负载，请保持屏幕静止…')
            const before=this.fps
            const probe=await this.measure(false,deadline)
            this.diagnosticEvent('restore.result',{fps:before,model:modelClass(this),ok:!this.restoreError,stage:'probe'})
            if(info.diagnostics){
                const board=String((info.hardware||{}).board||'')
                info.diagnostics.total_ms=Date.now()-started
                info.diagnostics.model_hint=/Almond/i.test(board)?'P5':/Cherry/i.test(board)?'X3S':/Melon/i.test(board)?'X6P':/Olive/i.test(board)?'P6':''
                info.diagnostics.model_mode=this.modelMode
                info.diagnostics.auto_class=this.autoClass
            }
            info.fps.probe=probe
            info.fps.before_probe=before
            info.fps.restore_accepted=probe.accepted10===undefined && !probe.attempted?null:!this.restoreError
            if(info.engine){
                info.engine.setrender_ok=probe.accepted10===undefined?null:probe.accepted10===true && probe.accepted60===true
                info.engine.setrender_resp=probe.accepted10===undefined?'not tested':'10='+String(probe.accepted10)+',60='+String(probe.accepted60)
                info.engine.render_route=nativeClass(modelClass(this))?'fpsctl':'dbg'
                if(nativeClass(modelClass(this))){
                    info.engine.fpsctl_ok=info.engine.setrender_ok
                    info.engine.setrender_ok=null;info.engine.setrender_resp='not tested'
                }
            }
            if(this.session!==epoch){this.diagnosticEvent('upload.cancel',{stage:'probe'});this.dismiss();return}
            this.stopUploadProgress();this.stage='86%'
            this.suppText='';this.imeHint=''
            this.show('note',this.restoreError?'原档恢复未确认，请重新选档':probe.referenceOnly?'调档未确认，可提交参考数据':probe.ok?'补充说明':'检测未完成，可提交诊断')
            if(info.evidence){
                const total=info.evidence.upload&&info.evidence.upload.bytes||utf8(JSON.stringify(info.evidence)).length
                this.message='证据包约 '+(total<1048576?Math.ceil(total/1024)+' KB':(total/1048576).toFixed(2)+' MB')+'；包含只读系统适配信息、原厂脚本和音频/输入诊断。确认后上传，可取消。'
            }
            const send=await new Promise(resolve=>{this._resolve=resolve})
            if(!send || !live()){this.suppText='';this.diagnosticEvent('upload.cancel',{stage:'send'});await this.diagnosticFlush();return}
            // The optional user_note remains explicitly user supplied and compatible with 1.0.9.
            // It never enters the persistent journal or passive system evidence.
            if(this.suppText.trim())info.user_note=this.suppText.trim().slice(0,200)
            this.suppText=''
            // Let the native popup watcher finish its 190ms exit and mount the
            // waiting frame before journal I/O or multi-MB trimming/serialization.
            this.show('wait','正在整理日志','正在保存并校验采集结果…');this.uploadProgress(86,94,12)
            await new Promise(resolve=>setTimeout(resolve,240))
            if(!live())return
            await this.diagnosticFlush()
            if(!live())return
            if(typeof journalFor==='function')try{info.events=journalFor(this).snapshot()}catch(_){}
            if(typeof fitEvidenceUpload==='function')info=fitEvidenceUpload(info)
            await new Promise(resolve=>setTimeout(resolve,0))
            if(!live())return
            const body=JSON.stringify(info)
            if(!await this.saveUploadBody(dir,body,()=>!this.dead&&this.visible&&this.session===epoch)){this.diagnosticEvent('upload.result',{ok:false,stage:'save',reason:'io'});await this.diagnosticFlush();this.info('上传未完成','无法保存本次诊断数据。');return}
            try {
                if(!live()){this.diagnosticEvent('upload.cancel',{stage:'save'});return}
                this.stage='95%';this.show('wait','正在上传','正在等待服务器确认…');this.uploadProgress(95,99,30)
                await this.send(body,dir,epoch)
            }finally {await sh('rm -f '+dir+'/upload.json')}
        })},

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
            } catch(_){if(!silent){this.annError='公告刷新失败，请检查网络';this.hint(this.annError)}}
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
                    this._uuid=null
                    try {
                        const r=JSON.parse(data)
                        if(r.editConfirmed && this.modal==='note') this.suppText=String(r.text||'').slice(0,200)
                    }catch(_){}
                    this.later('ime',()=>{try{gm.closeTextEdit(uuid)}catch(_){}},50)
                }
                gm.textEditFinished.on(this._imeHandler)
            }catch(_){this._gm=null}
        },
        openSupplementIME(){
            if(this.modal!=='note'||this._uuid)return
            try {this._uuid=this._gm.startTextEdit(JSON.stringify({text:this.suppText,placeholder:'填写机型或使用体验',autofocus:true,maxlength:200,showCursor:true,cursorColor:'#315da8',cursorSize:3,confirmButtonDisabledOnTextEmpty:false,inputType:'ZhCNPreferred',multiLinesEditVisible:true,capsLockSwitchOn:false,enterButtonText:'确定'}))}
            catch(_){this.imeHint='输入法不可用'}
        },
        finishNote(send){
            const resolve=this._resolve
            this._resolve=null
            if(resolve){this.dismiss();resolve(send)}
        },
        async send(body,dir){
            const ts=String(Math.floor(Date.now()/1000))
            const sig=toHex(hmacSha256(utf8(UPLOAD_SECRET),utf8(body+ts)))
            const args=' -w "\\n%{http_code}" -X POST '+HOST+'/api/upload -H "Content-Type: application/json" -H "X-Signature: '+sig+'" -H "X-Timestamp: '+ts+'" --data-binary @'+dir+'/upload.json 2>/dev/null'
            let timedOut=false
            this.later('upload',()=>{timedOut=true;this.info('上传超时','尚未确认服务器是否收到日志。')},30000)
            try {
                let res=await sh('curl -s -m 12'+args+'; rc=$?; if [ "$rc" = 6 ] || [ "$rc" = 7 ]; then echo; echo DNS; fi')
                if(!timedOut && !this.dead && res.endsWith('000\nDNS')) res=await sh('curl -s -m 16 '+RESOLVE+args)
                if(timedOut||this.dead) return
                const lines=res.split('\n'), code=lines.pop()
                let j={};try{j=JSON.parse(lines.join('\n'))}catch(_){}
                if(code==='200'&&j.ok===true) {
                    const msg='上传成功 · 编号 '+String(j.id||'').slice(0,32)
                    this.dismiss();this.hint(msg,30000)
                }else this.info('上传未完成',code==='429'?'上传频繁，请稍后再试。':'请检查网络连接或稍后重试。')
            }finally {clearTimeout(this._jobs.upload)}
        },
        doUploadLog(){return this.run('upload',async()=>{
            const dir=this.dir,epoch=this.session,started=Date.now()
            const deadline=started+20000
            if(!dir){this.info('无法上传','应用数据目录不可用');return}
            this.stage='8%';this.show('wait','准备诊断信息','采集适配数据并测试两档负载，请保持屏幕静止。')
            const info=await collectInfo(sh,()=>!this.dead && this.session===epoch,deadline)
            if(this.session!==epoch){this.dismiss();return}
            info.app.version=APP_VERSION;info.client_time=new Date().toISOString()
            this.message='正在自动测试 10 档和 60 档，请保持屏幕静止。'
            const before=this.fps
            const probe=await this.measure(false,deadline)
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
            if(this.session!==epoch){this.dismiss();return}
            this.suppText='';this.imeHint=''
            this.show('note',this.restoreError?'原档恢复未确认，请重新选档':probe.referenceOnly?'调档未确认，可提交参考数据':probe.ok?'补充说明':'检测未完成，可提交诊断')
            const send=await new Promise(resolve=>{this._resolve=resolve})
            if(!send || this.dead || !this.visible){this.suppText='';return}
            if(this.suppText.trim())info.user_note=this.suppText.trim().slice(0,200)
            this.suppText=''
            const body=JSON.stringify(info)
            if(!await save(dir,'upload.json',body)){this.info('上传未完成','无法保存本次诊断数据。');return}
            try {
                this.stage='95%';this.show('wait','正在上传','正在等待服务器确认…')
                await this.send(body,dir)
            }finally {await sh('rm -f '+dir+'/upload.json')}
        })},

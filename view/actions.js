        async recoverHold(){
            const dir=this.dir, epoch=this.session
            const live=()=>this.visible && !this.dead && epoch===this.session && this.persistent
            if(this.resetBlocked||!dir||!live()||this.retired||!LEVELS.includes(this.savedFps))return
            const cls=modelClass(this)
            if(nativeSafety().blocked || (nativeClass(cls) && !nativeSafety().allowed)){
                if(this.silent){const ok=await setStartup(dir,true,this.savedFps||this.fps,cls);if(live()){await this.readStartup();if(!ok)this.persistNote='无声开机保持尚未确认'}}
                else this.persistNote='当前固件暂不自动恢复，可上传诊断'
                return
            }
            if(this.modal==='model'||this.modal==='modelRisk')return
            const status=await inspectHold(dir,cls)
            if(!live())return
            if(status==='LIVE' && this.hasHook && (this.extreme || (cls==='C' && (probeNativeFps()||{}).fps===this.savedFps)))await smoothPolicy(dir,this.savedFps,cls,this.extreme)
            if(status==='UNKNOWN'){this.persistNote='未识别保持脚本，原文件已保留';return}
            if(status==='LIVE' && cls!=='B' && this.hasHook && (cls!=='C'||(probeNativeFps()||{}).fps===this.savedFps)){this.appliedFps=this.savedFps;return}
            if(status==='WAIT' && cls!=='B' && this.hasHook){this.persistNote='等待桌面恢复确认';return}
            const ok=await setStartup(dir,true,this.savedFps,cls)
            this.event('restore.result',{fps:this.savedFps,model:cls,ok,stage:'recover'})
            if(!live())return
            await this.readStartup()
            if(ok)this.appliedFps=this.savedFps
            else this.persistNote='未收到恢复确认，点刷新重试'
        },
        // selectedFps 只受用户点选和最新请求结算控制。fps 是最后获确认的档位。
        async apply(f,revision=this.pickRevision){
            const epoch=this.session
            const live=()=>epoch===this.session && !this.dead && this.visible
            if(!live()||!LEVELS.includes(f))return false
            const ok=await setLevel(f,modelClass(this))
            this.event('fps.apply',{fps:f,target:this.savedFps,model:modelClass(this),stage:'apply',ok})
            if(!live()){this.appliedFps=0;return false}
            if(!ok){
                if(revision===this.pickRevision)this.info('档位未更改',nativeFailureMessage())
                return false
            }
            this.appliedFps=f;this.fps=f
            if(revision!==this.pickRevision)return false
            const saved=this.savedFps===f || await save(this.dir,'target_fps',String(f))
            if(!live())return false
            this.event('setting.change',{setting:'target_fps',before:this.savedFps,after:f,ok:saved})
            if(saved)this.savedFps=f
            if(saved && revision===this.pickRevision && (this.extreme||modelClass(this)==='C'))await smoothPolicy(this.dir,f,modelClass(this),this.extreme)
            if(saved && this.persistent && modelClass(this)==='B' && !await syncCfgMount(this.dir,f)){
                this.appliedFps=0
                if(live() && revision===this.pickRevision)this.info('保持未更新','当前帧率已调整，重启配置未确认。请点刷新重试。')
                return false
            }
            if(revision!==this.pickRevision)return false
            if(!saved)this.info('档位未保存','接口已接受本次请求，重新打开后可能显示先前的档位。')
            return saved
        },
        cancelPick(next=0){
            this.pickRevision++
            this.selectedFps=next
            if(this._jobs)clearTimeout(this._jobs.pick)
            this.pendingFps=0
            const resolve=this._pickDone
            this._pickDone=null
            if(resolve)resolve(false)
        },
        pickFps(f){
            if(this.recoveryReadOnly||this.recoveryMode){this.openRecovery();return false}
            if(this.resetBlocked){this.info('请先完成全部还原','上次还原尚未完成，请从全部还原重试。');return}
            if(!this.ready||!this.visible||this.dead||this.modal||!LEVELS.includes(f)||(this.busy && this.busy!=='fps'))return
            if(modelClass(this)==='D'){this.adaptationUnsupported('暂不支持类',D_CLASS_DESCRIPTION);return false}
            if(this.retired){this.info('已停止适配',this.retired+' 暂无稳定的调帧方式，可使用上传诊断功能。');return}
            if(!this.busy && f===this.appliedFps && f===this.savedFps){this.cancelPick();return}
            this.cancelPick(f)
            this.pendingFps=f
            this._due=Date.now()+240
            const result=new Promise(resolve=>{this._pickDone=resolve})
            this.planPick()
            return result
        },
        planPick(){
            if(this.busy || !this.pendingFps)return
            const revision=this.pickRevision
            const ms=Math.max(0,this._due-Date.now(),(this._nextPick||0)-Date.now())
            this.later('pick',()=>this.commitPick(revision),ms)
        },
        async commitPick(revision){
            if(revision!==this.pickRevision)return
            const f=this.pendingFps,done=this._pickDone
            if(!f||this.busy||this.modal||!this.visible||this.dead){this.cancelPick();return}
            if(Date.now()<Math.max(this._due,this._nextPick||0)){this.planPick();return}
            this._pickDone=null;this.pendingFps=0
            if(f===this.appliedFps && f===this.savedFps){this.selectedFps=0;if(done)done(true);return}
            this.busy='fps';this._nextPick=Date.now()+1200
            let ok=false
            try{ok=await this.apply(f,revision)}catch(_){if(revision===this.pickRevision && this.visible&&!this.dead)this.info('档位未更改','请稍后再试。')}
            finally{
                this.busy=''
                if(revision===this.pickRevision)this.selectedFps=0
                if(done)done(ok)
                if(this.pendingFps && this.visible && !this.dead && !this.modal)this.planPick()
            }
        },
        stopDrive(){clearInterval(this._drive);this._drive=null;this.driveOn=false;this.driveFlip=false},
        async measure(retry,deadline=0){
            if(modelClass(this)==='D'){
                this.restoreError=false
                const sample=await probeFps(sh,async()=>false,()=>()=>{})
                return Object.assign({},sample,{referenceOnly:true,effective:false})
            }
            if(nativeClass(modelClass(this)) && !probeNativeFps()){
                this.restoreError=false
                return {ok:false,err:'native_probe_failed'}
            }
            const epoch=this.session, original=this.fps
            let expired=false,limit
            const live=()=>!expired && this.visible && !this.dead && epoch===this.session
            let changed=false, sample={ok:false}
            this.restoreError=false
            let pending=null, restoring=null
            const restore=()=>{
                if(!changed) return Promise.resolve(true)
                if(!restoring) restoring=Promise.resolve(pending).then(()=>setLevel(original,modelClass(this)))
                return restoring
            }
            this._restore=restore
            const change=async f=>{
                if(!live()) return null
                changed=true; this.stage=this.busy==='upload'?(f===10?'81%':'84%'):(f===10?'28%':'64%')
                pending=setLevel(f,modelClass(this))
                const ok=await pending
                return live()?ok:null
            }
            const drive=start=>{
                this.stopDrive()
                if(start && live()){
                    // The child owns its 16ms timer; parent render stays idle.
                    this.driveOn=true
                }
                return ()=>this.stopDrive()
            }
            try {
                if(deadline){
                    const result=probeFps(cmd=>live()?sh(cmd):'',change,drive)
                    const cutoff=new Promise(resolve=>{limit=setTimeout(()=>{
                        expired=true;this.stopDrive();resolve({ok:false,err:'deadline'})
                    },Math.max(1,deadline-Date.now()-3200))})
                    sample=await Promise.race([result,cutoff])
                    clearTimeout(limit)
                }else sample=await probeFps(sh,change,drive)
                if(retry && live() && sample.ok && !sample.referenceOnly && (sample.ratio<1.2 || sample.ratio>10)){
                    this.message='首轮波动较大，正在复测…'
                    sample=await probeFps(sh,change,drive)
                }
            } finally {
                this.stopDrive();this.stage=this.busy==='upload'?'86%':'90%'
                clearTimeout(limit)
                const recovered=restore()
                if(deadline && changed){
                    const timeout=new Promise(resolve=>{limit=setTimeout(()=>resolve(false),Math.max(1,deadline-Date.now()-150))})
                    this.restoreError=!await Promise.race([recovered,timeout]);clearTimeout(limit)
                }else this.restoreError=!await recovered
                this._restore=null
            }
            if(expired)return {ok:false,err:'deadline',attempted:changed}
            return live()?sample:{ok:false,err:'interrupted'}
        },
        doCheckFpsCapability(){return this.run('probe',async()=>{
            this.stage='5%';this.show('wait','正在检测帧率调节','约需 5 秒。请保持屏幕静止，异常时会复测一次。')
            const r=await this.measure(true)
            this.t10=r.ticks10||'–';this.t60=r.ticks60||'–';this.ratio=r.ok?r.ratio+'x':'–'
            this.checkBadge=r.ok?this.ratio:''
            const ref=!!(r.ok && r.referenceOnly)
            const unknown=!r.ok || (this.restoreError && !ref)
            this.checkState=unknown?'unknown':r.effective && !ref && !this.retired?'yes':'no'
            const title=unknown?(this.restoreError?'档位恢复未确认':'检测未完成'):
                this.checkState==='yes'?'帧率调节可用':'帧率调节不可用'
            let msg=this.checkState==='yes'?'两档负载差异明显。负载比仅反映调节响应。':'本次负载差异不足，建议空闲时再测。'
            if(this.retired)msg=this.retired+' 已停止适配，结果仅供参考。'
                if(ref)msg='调帧请求未获完整确认，负载比仅供参考。'
            if(modelClass(this)==='D')msg=D_CLASS_DESCRIPTION+'。检测结果仅供参考，可上传运行日志或使用开发者协助。'
            if(unknown)msg='未取得完整的两档样本，请在前台重试。'
            if(this.restoreError)msg=ref?'调档和恢复未确认，请重新选择原档位。':'请重新选择原档位。'
            console.warn('[PS] probe '+this.t10+'/'+this.t60+' restore='+!this.restoreError)
            this.show('result',title,msg)
        })},
        askConfirm(action){
            if(action==='reset'&&(this.recoveryMode||this.recoveryReadOnly||this._initFailed)){return this.prepareRecoveryReset()}
            if(!this.available()||!Object.prototype.hasOwnProperty.call(CONFIRM,action)) return
            const tip=action==='extreme' && this._p5 && modelClass(this)==='C' ? 'P5 普通 60 档已用 600 MHz。开启后其他档位也会优先保持 GPU 高频，让滚动和切页更流畅。帧率上限仍按所选档位。耗电和发热会增加，息屏或过热时降频。开机恢复由总开关控制。' : CONFIRM[action][1]
            this.action=action;this.show('confirm',CONFIRM[action][0],tip)
            if(action==='reset'){
                this.resetLeft=typeof recoveryResetSeconds==='function'?recoveryResetSeconds(this):10;this._resetDue=Date.now()+this.resetLeft*1000
                const tick=()=>{if(this.modal!=='confirm'||this.action!=='reset'||!this.visible||this.dead)return;this.resetLeft=Math.max(0,Math.ceil((this._resetDue-Date.now())/1000));if(this.resetLeft)this.later('resetTimer',tick,100)}
                this.later('resetTimer',tick,100)
            }
        },
        retryReset(){
            if(this.modal!=='resetFailed'||!this._resetAuthorized||this.busy||this.dead||!this.visible)return
            this.modal='';this.entered=false
            if(typeof this.prepareRecoveryReset==='function'){this._resetAuthorized=false;return this.prepareRecoveryReset()}
            return this.executeReset()
        },
        executeReset(){
            if(!this._resetAuthorized)return
            return this.run('reset',async()=>{
                this.show('wait','正在全部还原','正在停止自动应用并解除系统调整…')
                this.stage='8%';this._resetRunning=true
                let result
                try{result=await completeReset(this)}catch(_){result={ok:false,step:this.resetStep||'解除系统调整'}}finally{this._resetRunning=false}
                if(this.dead||!this.visible)return
                if(result.ok){
                    if(this.recoveryMode||this.recoveryReadOnly){
                        this._resetAuthorized=false;this.recoveryMode=true;this.recoveryReadOnly=true
                        this.recoveryStage='全部还原核验完成。可以重新读取进入应用，或保留界面后退出。'
                        this.recoveryDetails='全部系统清理步骤已完成；偏好备份和诊断历史保持。'
                        this.dismiss();return
                    }
                    if(this.dir&&typeof readSleepState==='function')try{await readSleepState(this,{passive:true})}catch(_){this._sleepNeedsRead=true}
                    if(this.dead||!this.visible)return
                    this._resetAuthorized=false;this.info('全部还原完成','笔上调度的系统调整已解除，APP仍保留。现在可以停用或卸载APP。')
                }
                else{
                    this.resetReport=result
                    if(typeof this.enterRecovery==='function')this.enterRecovery('全部还原尚未完成')
                    this.recoveryDetails=typeof this.recoveryReportText==='function'?this.recoveryReportText(result):'未完成：'+result.step
                    this.show('resetFailed','全部还原未完成',this.recoveryDetails||('未完成：'+result.step+'，请保留APP并重试；勿先卸载。'))
                }
            })
        },
        runConfirmed(){
            if(this.modal!=='confirm'||this.busy||!this.visible||this.dead) return
            if(this.action==='reset'&&(this.resetLeft>0||!this._resetDue||Date.now()<this._resetDue))return
            const action=this.action;this.dismiss()
            if(action==='reset'){this._resetAuthorized=true;return this.executeReset()}
            return this.run(action,async()=>{
                if(action==='extreme'){await this.updateExtreme(true)} else if(action==='softReboot'){
                    const result=await reloadDesktop()
                    if(!result)this.info('桌面重载未确认','未能核实唯一桌面进程，请刷新后重试。')
                } else if(action==='reboot') await sh('sync; (sleep 1; reboot) >/dev/null 2>&1 &')
                else if(action==='poweroff') await sh('sync; (sleep 1; if command -v safe_powerdown >/dev/null; then safe_powerdown nodelay; else poweroff; fi) >/dev/null 2>&1 &')
            })
        },

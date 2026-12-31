        async startStartupReading(){
            if(this.dead||this._startupWorkPending)return false
            this._startupCancelled=false;this._initFailed=false;this.initError='';this.ready=false
            this.recoveryMode=false;this.recoveryReadOnly=false;this._recoveryInitializing=true
            this._recoveryEpoch=(this._recoveryEpoch||0)+1;this.recoveryBusy=false;this.recoveryIdentityReady=false
            this.beginStartupScreen()
            const token=this._startupToken=(this._startupToken||0)+1,due=Date.now()+20000,page=this
            const live=()=>!page.dead&&!page._startupCancelled&&page._startupToken===token&&Date.now()<due
            const cancelled=()=>{const e=Error('startup_cancelled');e.startupReason=Date.now()>=due?'timeout':'cancelled';return e}
            let timer,rejectWait,pendingModelPrompt
            const stopped=new Promise((_,reject)=>{rejectWait=reject})
            // New pages can share this runtime with an unloaded page whose native
            // status read is still pending. Never inherit that page's deadline.
            const originalSh=sh._startupBase||sh
            const guardedSh=async command=>{
                if(!live())throw cancelled()
                const seconds=Math.max(1,Math.ceil((due-Date.now())/1000))
                const work=Promise.resolve().then(()=>originalSh('timeout -k 1 '+seconds+' sh -c '+quote(command)))
                const tracked=typeof startupTrackShell==='function'?startupTrackShell(page.dir,work,startupReadOnlyCommand(command)):work
                const result=await Promise.race([tracked,stopped])
                if(!live())throw cancelled()
                return result
            }
            guardedSh._startupBase=originalSh
            sh=guardedSh
            const definitions=this.$options&&this.$options.methods
            const scope=new Proxy(this,{
                get(target,key){
                    if(!live())throw cancelled()
                    if(key==='dead')return !live()||target.dead
                    if(key==='visible')return live()&&target.visible
                    if(key==='modal'&&pendingModelPrompt)return 'model'
                    if(key==='show')return function(type,title,message){
                        if(!live())return
                        if(type==='model'){pendingModelPrompt={type,title,message};return}
                        return target.show(type,title,message)
                    }
                    const value=definitions&&definitions[key]||target[key]
                    return typeof value==='function'?function(...args){if(!live())return;return value.apply(scope,args)}:value
                },
                set(target,key,value){if(!live())throw cancelled();target[key]=value;return true}
            })
            const step=async fn=>{if(!live())throw cancelled();const value=await Promise.race([Promise.resolve().then(fn),stopped]);if(!live())throw cancelled();return value}
            this.show('wait','正在读取数据','正在确认设备和已保存的真实设置，请稍候…');this.stage='8%'
            this._startupWorkPending=true
            const pulse=this._startupPulse=()=>{
                this._startupProgressTimer=null
                if(!live()||page.ready||page.modal!=='wait'||!page.visible)return
                const limit=page.startupEntryDone?92:68
                page.stage=Math.min(limit,parseFloat(page.stage||'8')+Math.max(0.2,(94-parseFloat(page.stage||'8'))/7)).toFixed(1)+'%'
                this._startupProgressTimer=setTimeout(pulse,180)
            }
            this._startupProgressTimer=setTimeout(pulse,180)
            timer=setTimeout(()=>{this._startupCancelled=true;rejectWait(cancelled())},20000)
            const work=(async()=>{
                this.dir=dataPath();this.initEditor()
                if(this._journal&&typeof this._journal.close==='function')this._journal.close()
                this._journal=createJournal(originalSh,this.dir)
                await step(()=>this._journal.start(APP_VERSION))
                let raw='',screen=null
                const candidates=['/etc/miniapp/resources/cfg.json','/userdata/miniapp/resources/cfg.json','/userdisk/miniapp/resources/cfg.json']
                for(let index=0;index<candidates.length;index++){
                    raw=await step(()=>sh(index===0?'cat /etc/miniapp/resources/cfg.json 2>/dev/null || cat /userdata/miniapp/resources/cfg.json 2>/dev/null':'head -c 16384 '+quote(candidates[index])+' 2>/dev/null'))
                    const part=(String(raw).match(/"screen"\s*:\s*\{[^}]*\}/)||[''])[0]
                    const field=k=>Number((part.match(new RegExp('"'+k+'"\\s*:\\s*"?(\\d+)'))||[])[1])
                    if(['width','height'].every(k=>Number.isInteger(field(k))&&field(k)>=200&&field(k)<=8192)&&(!/"fps_max"\s*:/.test(part)||SUPPORTED_LEVELS.includes(field('fps_max')))){screen=readScreen(raw);break}
                }
                if(!screen)throw Error('startup_invalid_screen')
                scope.sw=screen.w;scope.sh=screen.h;scope.fallback=screen.fps
                const phys=String(await step(()=>sh('head -1 /sys/class/drm/card0-DSI-1/modes 2>/dev/null || for m in /sys/class/drm/card*-*/modes; do [ -s "$m" ] && head -1 "$m" && break; done'))).match(/(\d+)x(\d+)/)
                const rotated=[90,270].includes(screen.direction)
                scope.autoPortrait=phys?+phys[rotated?1:2]>+phys[rotated?2:1]*1.2:scope.sh>scope.sw*1.2
                const board=await step(()=>sh('get_pcba_version 2>/dev/null | head -1'))
                const dt=await step(()=>sh('cat /proc/device-tree/model 2>/dev/null | tr -d "\\000"'))
                if(!String(board).trim()&&!String(dt).trim())throw Error('startup_invalid_identity')
                scope._nativeState=await step(()=>initNativeSafety(board,dt))
                scope.retired=retiredBoard(board)
                const mode=await step(()=>load(scope.dir,'layout_mode'))
                scope.applyLayout(mode)
                // Settle the actual canvas before native transitions. Heavy state
                // reads resume only when the finite introduction has completed.
                await step(()=>page.playStartupEntry())
                for(let i=0;i<5;i++)scope.later('card'+i,()=>{if(live())scope.shown=i+1},30+i*52)
                await step(()=>scope.monitor())
                await step(()=>scope.readSettings({board,dt,startupToken:token}))
                if(scope.visible&&scope.persistent&&scope.savedFps&&!scope.retired)await step(()=>scope.recoverHold())
                return mode
            })()
            // A native status promise may finish after the UI deadline. Its scope
            // can no longer write state; its shell guard still rejects follow-ups.
            const settled=work.finally(()=>{if(sh===guardedSh)sh=originalSh;page._startupWorkPending=false;page._recoveryInitializing=false;page._settingsReading=null;page.polling=false})
            try{
                const mode=await Promise.race([settled,stopped])
                if(!live())throw cancelled()
                this.ready=true;this.stage=this.startupEntryDone?'100%':'68%'
                clearTimeout(timer);clearTimeout(this._startupProgressTimer);this._startupProgressTimer=null;this._startupPulse=null
                this.event('app.ready',{fps:this.fps,target:this.savedFps,persistent:this.persistent,hook:this.hasHook,model:modelClass(this)})
                console.warn('[PS113] READY '+this.sw+'x'+this.sh+' fps='+this.fps+' persist='+this.persistState)
                return await new Promise(resolve=>{
                    this._startupScreenAbort=()=>resolve(false)
                    this.exitStartupScreen(()=>{
                        this._startupScreenAbort=null
                        if(this.dead||this._startupToken!==token){resolve(false);return}
                        if(this.modal==='wait')this.dismiss()
                        if(pendingModelPrompt)this.show(pendingModelPrompt.type,pendingModelPrompt.title,pendingModelPrompt.message)
                        if(!this.dir)this.info('存储暂不可用','仅支持临时调节，请检查应用数据目录。')
                        else if(this.resetBlocked&&typeof this.enterRecovery==='function'){this.enterRecovery('上次全部还原未完成');this.recoveryDetails=typeof this.recoveryReportText==='function'?this.recoveryReportText(this.resetReport):'可在恢复页查看并重试未完成步骤。';this.inspectRecovery()}
                        else if(!MODES.some(m=>m.id===mode))this.chooseLayout()
                        this.resume();resolve(true)
                    })
                })
            }catch(error){
                if(!this.dead&&this._startupToken===token){
                    this.clearStartupScreenTimers();const finishEntry=this._startupEntryResolve;this._startupEntryResolve=null;if(finishEntry)finishEntry();this.startupScreen=false;this.startupPhase='failed';this._startupScreenFinish=null
                    this._startupCancelled=true;this._initFailed=true;this.ready=false;this.busy=''
                    this.initError='应用数据读取未完成，系统调节已暂停。可在恢复页查看原因、备份修复偏好或确认后全部还原，无需反复重启。'
                    if(sh===guardedSh)sh=originalSh
                    if(typeof this.enterRecovery==='function')this.enterRecovery(error&&error.startupReason==='timeout'?'读取超过20秒':String(error&&error.message||'读取异常').slice(0,80))
                    this.event('app.failure',{stage:'init',reason:error&&error.startupReason==='timeout'?'timeout':'exception'})
                    this.show('startupFailed','数据读取异常',this.initError)
                }
                return false
            }finally{clearTimeout(timer);clearTimeout(this._startupProgressTimer);this._startupProgressTimer=null;this._startupPulse=null}
        },
        retryStartupReading(){
            if(this.dead||this.recoveryBusy||this._resetRunning)return false
            if(typeof recoveryMutationActive==='function'&&recoveryMutationActive(dataPath())){this.recoveryStage='偏好修复尚未结束，暂不并行读取设置。';return false}
            if(this._startupWorkPending){if(typeof this.enterRecovery==='function'){this.enterRecovery('上一次读取仍在收束');this.recoveryDetails='迟到回调已隔离，恢复页仍可查看；旧操作结束前不会并行修改数据。';return false}this.show('startupFailed','请重新启动APP','上次读取仍在结束，请关闭并重新启动APP。读取成功后可选择全部还原。');return false}
            return this.startStartupReading()
        },
        openStartupReset(){
            if(this.dead)return
        const recovery=typeof this.enterRecovery==='function'&&typeof this.inspectRecovery==='function'
        if(recovery){this.enterRecovery(this.initError||'数据读取失败');return this.inspectRecovery()}
            if(this._initFailed||!this.ready){this.show('startupFailed','请先重新启动APP','当前设备与设置尚未确认，无法安全执行全部还原。请关闭并重新启动APP；读取成功后进入工具中的“全部还原”，阅读提示并等待10秒确认。');return false}
            this.dismiss();return this.askConfirm('reset')
        },
        async readSleep(){return readSleepState(this)},
        async updateSleep(next){return updateSleepState(this,next)},
        resume(){
            if(!this.ready||this.dead||!this.visible||this.recoveryMode||this.recoveryReadOnly)return
            this.clockNow=Math.floor(Date.now()/60000)*60000
            this.later('clock',()=>this.resume(),60000-Date.now()%60000)
            if(!this.autoChecked) this.later('auto',()=>{
                if(this.available()){this.autoChecked=true;this.announcement(true)}
            },1000)
            if(this._pollScheduled||this._pollFlight)return
            const generation=this._pollGeneration||0,epoch=this.session
            const live=()=>!this.dead&&this.visible&&this.session===epoch&&(this._pollGeneration||0)===generation
            this._pollScheduled=true
            this.later('poll',async()=>{
                if(!live())return
                this._pollScheduled=false
                const flight={};this._pollFlight=flight
                try{
                    if(this.modal!=='motion' && this.modal!=='scene' && !this.busy && !this.pendingFps){
                        await this.monitor()
                        if(live()&&!this.busy&&!this.pendingFps&&this.modal!=='motion'&&this.modal!=='scene'&&(!this._sleepNextRead||Date.now()>=this._sleepNextRead)){
                            this._sleepNextRead=Date.now()+10000;await refreshSleepStatus(this)
                        }
                    }
                    if(live()&&typeof refreshSilentStatus==='function')await refreshSilentStatus(this)
                }catch(_){this.event('app.failure',{stage:'poll',reason:'exception'})}
                finally{
                    if(this._pollFlight===flight)this._pollFlight=null
                    this.resume()
                }
            },2000)
        },
        onShow(){if(!this.dead){const returning=!this.visible;this.visible=true;this._imeHidden=false;if(!this._uuid){this._imeOverlay=false;this._imeReturnUntil=0}if(returning){this._sleepNextRead=0;this._silentNextRead=0;this.resumeStartupScreen()}this.event('app.show',{fps:this.fps,target:this.savedFps,persistent:this.persistent});if(this.modal==='assist'){this.ensureAssist();if(this._assist)this._assist.open()}this.resume()}},
        onHide(){
            this.pauseStartupScreen()
            const editing=['note','touchGainSettings'].includes(this.modal)&&!this.dead&&(this._imeOpening||this._uuid||this._imeOverlay||Date.now()<(this._imeReturnUntil||0))
            if(editing){
                this.visible=false;this._imeHidden=true;this._pollGeneration=(this._pollGeneration||0)+1;this._pollScheduled=false
                if(this._jobs){clearTimeout(this._jobs.poll);clearTimeout(this._jobs.auto);clearTimeout(this._jobs.clock)}
                return
            }
            this.event('app.hide',{fps:this.fps,target:this.savedFps,pending:!!this.pendingFps})
            if(this._journal)this._journal.flush().catch(()=>{})
            if(this._jobs)clearTimeout(this._jobs.sleepInfoTimer)
            if(this.modal==='touchGainInfo'){this.dismiss();if(this._jobs)clearTimeout(this._jobs.touchGainInfo)}
            if(this.modal==='sleepInfo'||this.modal==='penTipInfo')this.dismiss()
            if(this._jobs)clearTimeout(this._jobs.penTipInfoTimer)
            this._resetAuthorized=false;if(this.modal==='resetFailed')this.dismiss()
            if(typeof this.clearEnhancementAnimation==='function')this.clearEnhancementAnimation()
            this.visible=false;this.session++;this._pollGeneration=(this._pollGeneration||0)+1;this._pollScheduled=false;this.cancelPick();this.stopDrive()
            if(this.modal==='note')this.finishNote(false)
            if(this._internal)this._internal.close()
            if(this._assist)this._assist.close()
            if(this._jobs){clearTimeout(this._jobs.poll);clearTimeout(this._jobs.auto);clearTimeout(this._jobs.clock)}
            if(this.modal==='motion'||this.modal==='scene')this.closeMotion()
            if(this.modal==='modelRisk')this.cancelModelWarning()
            if(this.modal==='confirm'||this.modal==='rebootChoice') this.dismiss()
            if(this._restore) this._restore()
        },
        onUnload(){
            if(this.dead)return
            this.event('app.unload',{fps:this.fps,target:this.savedFps})
            if(this._journal)this._journal.flush().catch(()=>{})
            this.dead=true;this._startupCancelled=true;this._startupToken=(this._startupToken||0)+1;this.onHide();this.finishNote(false)
            this.startupScreen=false;this._startupScreenFinish=null;this._startupPulse=null
            if(this._startupScreenAbort){this._startupScreenAbort();this._startupScreenAbort=null}
            if(this._journal&&typeof this._journal.close==='function')this._journal.close()
            if(this._jobs) Object.keys(this._jobs).forEach(k=>clearTimeout(this._jobs[k]))
            try {if(this._uuid)this._gm.closeTextEdit(this._uuid)}catch(_){}
            try {if(this._gm)this._gm.textEditFinished.off(this._imeHandler)}catch(_){}
            this._gm=null
        }
    },
    async mounted(){
        this._jobs={}
        return this.startStartupReading()
    },
    beforeDestroy(){this.onUnload()},
    unmounted(){this.onUnload()}
}

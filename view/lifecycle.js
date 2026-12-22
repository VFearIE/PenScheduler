        async readSleep(){return readSleepState(this)},
        async updateSleep(next){return updateSleepState(this,next)},
        resume(){
            if(!this.ready||this.dead||!this.visible)return
            this.later('poll',async()=>{
                if(this.modal!=='motion' && this.modal!=='scene' && !this.busy && !this.pendingFps && this.visible){
                    await this.monitor()
                    if(!this._sleepNextRead||Date.now()>=this._sleepNextRead){this._sleepNextRead=Date.now()+10000;await refreshSleepStatus(this)}
                }
                this.resume()
            },2000)
            if(!this.autoChecked) this.later('auto',()=>{
                if(this.available()){this.autoChecked=true;this.announcement(true)}
            },1000)
        },
        onShow(){if(!this.dead){this.visible=true;this._sleepNextRead=0;this.event('app.show',{fps:this.fps,target:this.savedFps,persistent:this.persistent});if(this.modal==='assist'){this.ensureAssist();if(this._assist)this._assist.open()}if(this.modal==='powerKeyChallenge')this.pollPowerKey();this.resume()}},
        onHide(){
            this.event('app.hide',{fps:this.fps,target:this.savedFps,pending:!!this.pendingFps})
            if(this._journal)this._journal.flush().catch(()=>{})
            if(this._jobs)clearTimeout(this._jobs.sleepInfoTimer)
            if(this.modal==='sleepInfo'||this.modal==='penTipInfo'||this.modal==='powerKeyManual')this.dismiss()
            if(this._jobs)clearTimeout(this._jobs.penTipInfoTimer)
            if(this._jobs)clearTimeout(this._jobs.powerKeyPoll)
            this._resetAuthorized=false;if(this.modal==='resetFailed')this.dismiss()
            if(typeof this.clearEnhancementAnimation==='function')this.clearEnhancementAnimation()
            this.visible=false;this.session++;this.cancelPick();this.stopDrive()
            if(this._assist)this._assist.close()
            if(this._jobs){clearTimeout(this._jobs.poll);clearTimeout(this._jobs.auto)}
            if(this.modal==='motion'||this.modal==='scene')this.closeMotion()
            if(this.modal==='modelRisk')this.cancelModelWarning()
            if(this.modal==='confirm'||this.modal==='rebootChoice') this.dismiss()
            if(this._restore) this._restore()
        },
        onUnload(){
            if(this.dead)return
            this.event('app.unload',{fps:this.fps,target:this.savedFps})
            if(this._journal)this._journal.flush().catch(()=>{})
            this.stopPowerKey()
            this.dead=true;this.onHide();this.finishNote(false)
            if(this._jobs) Object.keys(this._jobs).forEach(k=>clearTimeout(this._jobs[k]))
            try {if(this._uuid)this._gm.closeTextEdit(this._uuid)}catch(_){}
            try {if(this._gm)this._gm.textEditFinished.off(this._imeHandler)}catch(_){}
            this._gm=null
        }
    },
    async mounted(){
        this._jobs={};this.dir=dataPath();this.initEditor()
        this._journal=createJournal(sh,this.dir)
        await this._journal.start(APP_VERSION)
        const screen=readScreen(await sh('cat /etc/miniapp/resources/cfg.json 2>/dev/null || cat /userdata/miniapp/resources/cfg.json 2>/dev/null'))
        this.sw=screen.w;this.sh=screen.h;this.fallback=screen.fps
        const phys=(await sh('head -1 /sys/class/drm/card0-DSI-1/modes 2>/dev/null || for m in /sys/class/drm/card*-*/modes; do [ -s "$m" ] && head -1 "$m" && break; done')).match(/(\d+)x(\d+)/)
        const rotated=[90,270].includes(screen.direction)
        this.autoPortrait=phys ? +phys[rotated?1:2] > +phys[rotated?2:1]*1.2 : this.sh>this.sw*1.2
        if(this.dead)return
        const board=await sh('get_pcba_version 2>/dev/null | head -1')
        const dt=await sh('cat /proc/device-tree/model 2>/dev/null | tr -d "\\000"')
        this._nativeState=await initNativeSafety(board,dt)
        this.retired=retiredBoard(board)
        if(this.dead)return
        const mode=await load(this.dir,'layout_mode')
        this.applyLayout(mode)
        for(let i=0;i<5;i++) this.later('card'+i,()=>{this.shown=i+1},30+i*52)
        await this.monitor()
        if(this.dead)return
        await this.readSettings()
        if(this.visible && !this.dead && this.persistent && this.savedFps && !this.retired)await this.recoverHold()
        if(this.dead)return
        this.ready=true
        if(!this.dir)this.info('存储暂不可用','仅支持临时调节，请检查应用数据目录。')
        else if(this.resetBlocked)this.info('上次全部还原未完成','自动重新应用已暂停，请从全部还原继续。')
        else if(!MODES.some(m=>m.id===mode))this.chooseLayout()
        this.event('app.ready',{fps:this.fps,target:this.savedFps,persistent:this.persistent,hook:this.hasHook,model:modelClass(this)})
        this.resume()
        console.warn('[PS113] READY '+this.sw+'x'+this.sh+' cores='+this.cores.length+' fps='+this.fps+' persist='+this.persistState+' battery='+this.battery.capacity+' layout='+this.layoutMode)
    },
    beforeDestroy(){this.onUnload()},
    unmounted(){this.onUnload()}
}

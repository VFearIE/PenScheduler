const px = n => Math.round(n)+'px'
export default {
    data() {
        return {
            dir:'', ready:false, visible:true, dead:false, session:0, polling:false,
            appVersion:APP_VERSION, release:RELEASE, aboutIcon:aboutIconImg,
            credits:[{name:'56dz',detail:'适配了X6P等一系列B类设备，并对P5等C类设备帧率调节路径实现有重要帮助'},{name:'Magniswan',detail:'为无声模式实现提供了基础框架'},{name:'nval',detail:'PB浏览器项目证明了P5上能够实现APP内60帧，渲染路径对于本项目有启发性'},{name:'小恒',detail:'OpenFalcon 项目证明了 P5上可以实现一定体系下的60帧，源码对于掌握P5的渲染流程有着重要帮助'}],
            assistConnected:false,assistPending:false,assistCode:'',assistStatus:'未连接',assistRemaining:0,assistBusy:'',assistProgress:8,assistFeedback:'',
            rebootChoice:'',resetLeft:15,resetBlocked:false,resetStep:'',
            sceneX:0,sceneY:0,sceneShown:false,sceneSpring:false,
            motionStats:'',motionRates:'',motionShown:false,motionMode:0,motionX:0,motionY:0,
            pendingModel:'',riskLeft:5,modelMode:'auto',autoClass:'未知',modelTitle:'自动',
            layoutMode:'auto', layoutLabel:'自动', layouts:MODES, isPortraitV:false,
            sw:936, sh:280, autoPortrait:false, shown:0, entered:false,
            enhancementExpanded:false, enhancementAnimation:'idle', enhancementVisible:0,
            sleepEnabled:false,sleepState:'读取中',sleepAvailable:false,sleepSeen:false,sleepInfoLeft:3,sleepNativeStatus:null,
            sleepKeyVerified:false,sleepInfoFirst:false,powerKeyState:'idle',powerKeyToken:'',powerKeyBusy:false,powerKeySaveError:false,powerKeyManualLeft:5,
            penTipEnabled:false,penTipState:'已关闭',penTipAvailable:false,penTipSeen:false,penTipInfoLeft:3,penTipOn:penTipOnImg,penTipOff:penTipOffImg,
            statusSpeakerOff:statusSpeakerOffImg,statusSpeakerOn:statusSpeakerOnImg,statusSleepOff:statusSleepOffImg,statusSleepOn:statusSleepOnImg,statusTipOff:statusTipOffImg,statusTipOn:statusTipOnImg,
            options:[LEVELS.slice(0,3),LEVELS.slice(3)], fps:30, fallback:30,
            silent:false,silentSeen:false,silentAvailable:false,silentState:'读取中',silentInfoLeft:3,speakerMuted:speakerMutedImg,speakerOpen:speakerOpenImg,sleepSunOn:sleepSunOnImg,sleepSunOff:sleepSunOffImg,enhancementChevron:enhancementChevronImg,
            pendingFps:0, selectedFps:0, pickRevision:0, appliedFps:0, savedFps:0, retired:'', hasHook:false,
            extreme:false,gpuMax:0,persistent:false, persistState:'读取中', persistNote:'点击开关更改启动设置',
            gpuMHz:'–',cores:[], battery:readings('').b, metrics:[{k:'temp',t:'温度',u:'℃'},{k:'voltage',t:'电压',u:'V'},{k:'current',t:'电流',u:'mA'}],
            logSizeText:'–', busy:'', flash:'', modal:'', title:'', message:'', action:'',
            checkState:'unknown', checkBadge:'', t10:'–', t60:'–', ratio:'–', driveOn:false,driveFlip:false,stage:'8%',
            annTime:'',annText:'',annLoading:false,annIsNew:false,annError:'',autoChecked:false,
            uploadText:HINT, suppText:'',imeHint:'',restoreError:false
        }
    },
    computed:{
        desktopReloadWarning(){return DESKTOP_RELOAD_WARNING},
        rebootOptionStyle(){const space=Math.max(144,Math.min(860,this.sh-112));return {height:px(Math.floor((space-16)/2)),marginBottom:'8px'}},
        silentReadout(){return this.silentState==='已启用'?'启用':this.silentState==='已关闭'?'关闭':this.silentState==='暂不支持'?'不支持':'待确认'},
        sleepReadout(){
            const state=this.sleepNativeStatus
            if(this.sleepState==='已启用'&&state&&state.ok&&state.protected)return '禁用'
            if(this.sleepState==='已关闭'&&state&&state.ok&&!state.protected)return '原厂'
            if(state&&state.ok&&state.protected)return '禁用'
            return '待确认'
        },
        statusBarStacked(){return this.sw<650},
        headerHeight(){return this.statusBarStacked?51:37},
        headerBrandVisible(){return this.sw>=480},
        headerReadoutStyle(){return {fontSize:px(this.sw<320?10:12)}},
        headerDividerStyle(){return {marginLeft:px(this.sw<320?4:7),marginRight:px(this.sw<320?4:7)}},
        headerStatusStyle(){return {flexDirection:'row',alignItems:'center',justifyContent:'flex-end'}},
        headerMetaStyle(){return {marginLeft:this.statusBarStacked?'6px':'12px'}},
        headerStatusIconStyle(){return {width:px(this.sw<650?16:18),height:px(this.sw<650?16:18),marginLeft:px(this.sw<650?6:10),position:'relative'}},
        headerFpsStyle(){return {height:px(this.sw<650?22:25),lineHeight:px(this.sw<650?18:21),fontSize:px(this.sw<650?11:12),marginLeft:px(this.sw<650?9:13),paddingLeft:px(this.sw<650?7:9),paddingRight:px(this.sw<650?7:9)}},
        clockText(){const d=new Date();return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')},

        silentDescription(){return SILENT_WARNING},
        silentWarning(){return SILENT_WARNING_RED},
        silentIconStyle(){return {width:px(this.isPortraitV?44:62),height:px(this.isPortraitV?44:62)}},
        silentCardStyle(){
            const base=Math.max(220,Math.min(320,Math.round(this.sw*0.26)))
            return {width:px(this.isPortraitV?Math.min(500,this.sw-16):base/2),height:px(this.isPortraitV?130:Math.min(310,Math.max(195,this.sh-45))),marginRight:this.isPortraitV?'0px':'8px',marginBottom:this.isPortraitV?'8px':'0px'}
        },
        enhancementDimension(){
            const base=Math.max(220,Math.min(320,Math.round(this.sw*0.26)))
            const cardW=this.isPortraitV?Math.min(500,this.sw-16):base
            const cardH=this.isPortraitV?260:Math.min(310,Math.max(195,this.sh-45))
            return {width:this.isPortraitV?cardW:Math.round(cardW/2),height:this.isPortraitV?Math.round(cardH/2):cardH}
        },
        enhancementEntryBodyStyle(){
            const d=this.enhancementDimension
            return {width:px(Math.max(0,d.width-20)),height:px(Math.max(0,d.height-34))}
        },
        enhancementTitleStyle(){
            const d=this.enhancementDimension,w=Math.max(0,d.width-20),h=Math.max(0,d.height-34)
            return {left:'0px',top:'0px',width:px(this.isPortraitV?w*0.3:w),height:px(this.isPortraitV?h:h*0.3)}
        },
        enhancementTitleTextStyle(){
            const d=this.enhancementDimension,w=Math.max(0,d.width-20),h=Math.max(0,d.height-34)
            const size=Math.floor(Math.min(30,(this.isPortraitV?w*0.3:w)/2.2,(this.isPortraitV?h:h*0.3)/2.15))
            return {fontSize:px(Math.max(16,size)),lineHeight:px(Math.max(18,size*1.05))}
        },
        enhancementTitleSecondCharStyle(){return Object.assign({},this.enhancementTitleTextStyle,{marginLeft:px(Math.max(3,Math.round(parseInt(this.enhancementTitleTextStyle.fontSize)*0.16)))})},
        enhancementArrowAnchorStyle(){
            const d=this.enhancementDimension,w=Math.max(0,d.width-20),h=Math.max(0,d.height-34)
            const edge=Math.min(36,this.isPortraitV?h*0.9:w*0.9)
            const cx=this.isPortraitV?w*(0.3+0.7*0.5-0.7*0.1):w/2
            const cy=this.isPortraitV?h/2:h*(0.3+0.7*0.5)
            return {left:px(cx-edge/2),top:px(cy-edge/2),width:px(edge),height:px(edge)}
        },
        enhancementChevronStyle(){return {transform:'rotate('+((this.isPortraitV?90:0)-(this.enhancementExpanded?180:0))+'deg)',transformOrigin:'50% 50%'}},
        enhancementFeatures(){return [{id:'silent',title:'无声模式'},{id:'sleep',title:'系统休眠'},{id:'penTip',title:'智能笔头'}]},
        enhancementFeatureCount(){return this.enhancementFeatures.length},
        enhancementEntryStyle(){
            const d=this.enhancementDimension
            return {width:px(d.width),height:px(d.height),marginRight:this.isPortraitV?'0px':'8px',marginBottom:this.isPortraitV?'8px':'0px',padding:'10px',opacity:this.shown>1?1:0.88,transform:this.shown>1?'translateY(0px)':'translateY(5px)'}
        },
        enhancementCardsStyle(){
            const d=this.enhancementDimension, open=this.enhancementExpanded
            return {width:px(this.isPortraitV?d.width:(open?d.width*this.enhancementFeatureCount+8*(this.enhancementFeatureCount-1):0)),height:px(this.isPortraitV?(open?d.height*this.enhancementFeatureCount+8*(this.enhancementFeatureCount-1):0):d.height),overflow:'hidden',opacity:open?1:0,flexDirection:this.isPortraitV?'column':'row'}
        },
        enhancementWrapStyle(){
            const d=this.enhancementDimension, open=this.enhancementExpanded
            return {width:px(this.isPortraitV?d.width:(open?d.width*(this.enhancementFeatureCount+1)+8*this.enhancementFeatureCount:d.width)),height:px(this.isPortraitV?(open?d.height*(this.enhancementFeatureCount+1)+8*this.enhancementFeatureCount:d.height):d.height),flexDirection:this.isPortraitV?'column':'row',flexShrink:0,transitionProperty:'width,height',transitionDuration:'320ms',transitionTimingFunction:'ease-out',marginRight:this.isPortraitV?'0px':'8px',marginBottom:this.isPortraitV?'8px':'0px'}
        },
        sleepDescription(){return typeof SLEEP_WARNING!=='undefined'?SLEEP_WARNING:'启用=禁用原厂休眠，阻止自动降暗、息屏、Wi-Fi / 蓝牙休眠、系统深睡及休眠后的自动关机策略。'},
        sleepWarning(){return typeof SLEEP_WARNING_RED!=='undefined'?SLEEP_WARNING_RED:'持续运行可能增加耗电和发热，请关注电量与设备温度。'},
        sleepWarningStyle(){return {fontSize:px(Math.max(17,Math.min(23,this.sw/24))*0.75),lineHeight:px(Math.max(25,Math.min(34,this.sw/16))) }},
        temporarilyUnsupported(){return modelClass(this)==='D'},
        assistActionsStyle(){return {flexDirection:!this.isPortraitV&&this.sw>=650&&this.sh<=320?'row':'column',width:'100%'}},
        assistButtonStyle(){const row=!this.isPortraitV&&this.sw>=650&&this.sh<=320;return {width:row?px(Math.min(174,Math.floor((this.sw-80)/2))):'100%',height:px(this.sh<=300?46:56),marginLeft:row?'5px':'0px',marginRight:row?'5px':'0px'}},
        assistCompact(){return this.sh<=300&&this.sw<650},
        assistDetailStyle(){return this.assistCompact?{margin:'1px'}:{}},
        assistControlStyle(){return this.assistCompact?{padding:'2px 8px'}:{}},
        assistHeaderStyle(){return this.assistCompact?{height:'40px'}:{}},
        assistClock(){const n=Math.max(0,this.assistRemaining||0);return Math.floor(n/60)+'分'+String(n%60).padStart(2,'0')+'秒'},
        assistBodyStyle(){return {width:px(Math.min(this.sw-32,880)),flexDirection:!this.isPortraitV&&this.sw>=650?'row':'column'}},
        assistCodeStyle(){return {fontSize:px(Math.min(82,Math.max(36,(this.sw-64)/6.5)))}},
        assistRemainingStyle(){return {width:Math.min(100,Math.max(0,this.assistRemaining/72))+'%'}},
        coreRows(){
            const items=this.cores.length?this.cores:[0,1,2,3].map(id=>({id:String(id),ghz:'–'}))
            const rows=[]
            for(let i=0;i<items.length;i+=2)rows.push(items.slice(i,i+2))
            return rows
        },
        sceneW(){return this.sw>=650?Math.round(this.sw*0.75):this.sw},
        sceneH(){return Math.max(72,Math.min(240,this.sh-26))},
        sceneCardStyle(){return {height:px(this.sh-1),transform:'translateX('+this.sceneX+'px)'}},
        pxMotion(){return px(Math.max(52,Math.min(180,Math.round(this.sw*0.15))))},
        motionLaneStyle(){return {width:px(this.sw),height:px(Math.floor((this.sh-(this.sw>=650?84:this.sw>=440?114:148))/2))}},
        pageStyle(){return {width:px(this.sw),height:px(this.sh)}},
        barStyle(){return {width:px(this.sw-20),marginLeft:'10px',height:px(this.headerHeight)}},
        railStyle(){
            const w=this.isPortraitV ? Math.min(500,this.sw-16) : this.sw-16
            const available=Math.max(0,this.sh-this.headerHeight-8)
            const h=this.isPortraitV?available:Math.min(310,available)
            return {width:px(w),height:px(h),left:px((this.sw-w)/2),top:px(this.headerHeight+(available-h)/2)}
        },
        stripStyle(){return {flexDirection:this.isPortraitV?'column':'row'}},
        tapSize(){return {height:px(this.isPortraitV || this.sh>=280 ? 40 : 33)}},
        chargeStyle(){return {width:(Number(this.battery.capacity)||0)+'%'}},
        sheetStyle(){return {width:px(Math.min(this.action==='extreme'?500:this.modal==='ann'?680:this.modal==='model'?488:this.modal==='modelRisk'?428:this.modal==='silentInfo'||this.modal==='penTipInfo'||this.modal==='sleepInfo'||this.modal==='powerKeyChallenge'||this.modal==='powerKeyManual'||this.modal==='rebootChoice'||(this.modal==='confirm'&&['reset','softReboot'].includes(this.action))?500:340,this.sw-18))}},
        modelChoiceStyle(){return {height:px(this.sw<440?80:Math.max(39,Math.min(48,Math.floor((this.sh-74)/4)-4)))}},
        bodyStyle(){
            if(this.modal==='rebootChoice')return {height:px(Math.max(144,Math.min(860,this.sh-112)))}
            if(this.modal==='confirm'&&['reset','softReboot'].includes(this.action))return {height:px(Math.min(160,Math.max(56,this.sh-(this.action==='reset'?180:110))))}
            if(this.modal==='motionMenu')return {height:px(98)}
            if(this.modal==='model')return {height:px(Math.min(this.sw<440?336:208,this.sh-74))}
            if(this.modal==='modelRisk')return {height:px(Math.min(this.sw<390?150:100,this.sh-122))}
            if(this.modal==='silentInfo'||this.modal==='penTipInfo')return {height:px(Math.min(190,Math.max(110,this.sh-152)))}
            if(this.modal==='powerKeyChallenge'||this.modal==='powerKeyManual')return {height:px(Math.max(46,Math.min(240,this.sh-198)))}
            if(this.modal==='sleepInfo')return {height:px(Math.min(220,Math.max(125,this.sh-152)))}
            if(this.modal==='result')return {height:px(Math.min(96,Math.max(55,this.sh-158)))}
            if(this.modal==='confirm' && this.action==='extreme')return {height:px(Math.min(124,this.sh-116))}
            const space=this.sh- (this.modal==='layout'||this.modal==='wait'?85:125)
            const wanted=({layout:147,ann:250,note:130,result:95,confirm:62,wait:60,info:80})[this.modal]||80
            return {height:px(Math.min(wanted, Math.max(56,space)))}
        }
    },
    methods:{
        enhancementFeatureStyle(i){
            const d=this.enhancementDimension,open=this.enhancementExpanded,visible=this.enhancementVisible>i
            const axis=this.isPortraitV?'Y':'X'
            return {width:px(d.width),height:px(d.height),marginRight:this.isPortraitV?'0px':'8px',marginBottom:this.isPortraitV?'8px':'0px',padding:this.isPortraitV?'6px 8px':'10px 8px',opacity:visible?1:0,transform:'translate'+axis+'('+(visible?0:-22)+'px)'}
        },
        noop(){},
        event(name,data){if(this._journal)this._journal.event(name,data)},
        tapVersion(){
            if(!this.available())return
            const now=Date.now()
            this._versionTaps=now-(this._versionTapAt||0)<1200?(this._versionTaps||0)+1:1
            this._versionTapAt=now
            if(this._versionTaps<5)return
            this._versionTaps=0;this.modal='assist';this.ensureAssist()
            if(this._assist)this._assist.open()
        },
        ensureAssist(){
            if(this._assist||!this.dir)return
            this._assist=createAssist({exec:sh,binary:this.dir+'/assist/psassist',directory:this.dir+'/assist',origin:HOST,ca:this.dir+'/assist/ca.pem',changed:s=>{
                if(this.dead)return
                this.assistConnected=s.connected;this.assistPending=s.pending;this.assistCode=s.code
                this.assistStatus=s.status;this.assistRemaining=s.remaining
            }})
        },
        closeAssist(){if(this.assistBusy)return;if(this._assist)this._assist.close();this.dismiss()},
        async prepareAssist(){
            if(!this.dir)return false
            const currentWorkspace=typeof $workspace!=='undefined'?String($workspace).replace(/\/+$/,''):''
            const active=/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/[ab]$/.test(currentWorkspace)?currentWorkspace:''
            const candidates=[active,this.dir.replace(/\/data$/,'')+'/a',this.dir.replace(/\/data$/,'')+'/b'].filter(Boolean).map(quote).join(' ')
            const command=`umask 077
mkdir -p ${this.dir}/assist || exit 1
[ ! -L ${this.dir}/assist ] && chmod 700 ${this.dir}/assist || exit 1
src=
for p in ${candidates}; do
    if [ -f "$p/assist-device" ] && [ -f "$p/assist-ca.pem" ] && [ -f "$p/assets/awake-helper" ]; then src=$p; break; fi
done
[ -n "$src" ] || exit 1
if [ -f ${this.dir}/assist/psassist ]; then
    state=$(${this.dir}/assist/psassist status ${this.dir}/assist 2>/dev/null | head -1)
    case "$state" in PSA1|CONNECTING) echo READY; exit 0;; ENDED) ;; *) exit 1;; esac
fi
for item in psassist ca.pem awake-helper lock; do [ ! -L ${this.dir}/assist/$item ] && [ ! -d ${this.dir}/assist/$item ] || exit 1; done
exec 8>${this.dir}/assist/lock || exit 1
flock -n 8 || exit 1
cp "$src/assist-device" ${this.dir}/assist/psassist.new && chmod 700 ${this.dir}/assist/psassist.new && mv -f ${this.dir}/assist/psassist.new ${this.dir}/assist/psassist || exit 1
cp "$src/assist-ca.pem" ${this.dir}/assist/ca.pem.new && chmod 600 ${this.dir}/assist/ca.pem.new && mv -f ${this.dir}/assist/ca.pem.new ${this.dir}/assist/ca.pem || exit 1
cp "$src/assets/awake-helper" ${this.dir}/assist/awake-helper.next && chmod 700 ${this.dir}/assist/awake-helper.next && mv -f ${this.dir}/assist/awake-helper.next ${this.dir}/assist/awake-helper || exit 1
mkdir -p ${this.dir}/power && [ ! -L ${this.dir}/power ] && chmod 700 ${this.dir}/power || exit 1
echo READY`
            const ok=await sh(command)==='READY'
            if(!ok)this.assistStatus='连接暂不可用'
            return ok
        },
        async assistOperation(name,fn){
            if(this.assistBusy||(this.assistPending&&name!=='正在断开'))return false
            this.assistBusy=name;this.assistProgress=8;this.assistFeedback=''
            const pulse=()=>{if(!this.assistBusy)return;this.assistProgress=Math.min(91,this.assistProgress+Math.max(1,(93-this.assistProgress)/7));this.later('assistProgress',pulse,180)}
            this.later('assistProgress',pulse,180)
            try{const ok=await fn();this.assistFeedback=ok?(name==='续期'?'已续期至 120 分钟':name==='正在断开'?'连接已取消':'连接请求已发送'):'操作未确认，请检查连接后重试';return ok}
            catch(_){this.assistFeedback='操作未完成，请重试';return false}
            finally{this.assistBusy='';if(this._jobs)clearTimeout(this._jobs.assistProgress)}
        },
        async generateAssist(){return this.assistOperation('正在连接',async()=>{this.ensureAssist();if(!this._assist)return false;return await this.prepareAssist()&&await this._assist.generate()})},
        async renewAssist(){return this.assistOperation('续期',()=>this._assist?this._assist.renew():false)},
        async cancelAssist(){if(this.assistBusy)return false;return this.assistOperation('正在断开',()=>this._assist?this._assist.cancel():false)},
        clearMotion(){
            if(this._jobs){clearTimeout(this._jobs.motion);clearTimeout(this._jobs.turn)}
            clearInterval(this._motionInterval);this._motionInterval=null
            this.sceneShown=false;this.sceneSpring=false;this.sceneX=0;this.sceneY=0
            this.motionShown=false;this.motionX=0;this.motionY=0
        },
        async sampleMotion(seq){
            const live=()=>seq===this._sampleSeq && (this.modal==='motion'||this.modal==='scene') && this.visible && !this.dead
            if(!live())return
            const raw=await sh(MOTION_SAMPLE)
            if(!live())return
            const m=parseMotionSample(raw)
            this.motionStats=m.stats;this.motionRates=m.rate
            this.later('motionSample',()=>this.sampleMotion(seq),m.rate?400:1300)
        },
        openMotion(){
            if(!this.available())return
            this.show('motionMenu','动画测试')
        },
        launchMotion(type){
            if(this.modal!=='motionMenu'||!this.visible||this.dead||!['motion','scene'].includes(type))return
            this.modal=type;this.motionMode=0
            if(type==='scene')this.playScene();else this.playMotion()
            this.motionStats='采样中…';this.motionRates=''
            this._sampleSeq=(this._sampleSeq||0)+1
            const seq=this._sampleSeq
            this.later('motionSample',()=>this.sampleMotion(seq),280)
        },
        playScene(){
            if(this.modal!=='scene'||this.dead||!this.visible)return
            this.clearMotion()
            const step=Math.floor(1000/this.fps)
            const live=()=>this.visible&&!this.dead&&this.modal==='scene'
            this.later('motion',()=>{
                if(!live())return
                this.sceneShown=true
                this.later('turn',()=>{
                    if(!live())return
                    this.sceneY=-Math.min(1200,Math.max(220,2072-this.sh))
                    this.later('turn',()=>{
                        if(!live())return
                        this.sceneY=0;this.sceneX=-Math.min(620,Math.round(this.sw*0.75))
                        this.later('turn',()=>{
                            if(!live())return
                            this.sceneSpring=true;this.sceneX=0
                            const start=Date.now()
                            this._motionInterval=setInterval(()=>{
                                if(!live()){this.clearMotion();return}
                                const dt=(Date.now()-start)%850
                                this.sceneY=-Math.round(290*(1-Math.cos(dt/62)*Math.exp(-dt/240)))
                            },step)
                            this.later('turn',()=>{
                                if(live())this.closeMotion()
                            },2650)
                        },2750)
                    },2750)
                },350)
            },40)
        },
        switchMotion(){this.motionMode=(this.motionMode+1)%3;this.playMotion()},
        closeMotion(){this._sampleSeq=(this._sampleSeq||0)+1;if(this._jobs)clearTimeout(this._jobs.motionSample);this.clearMotion();this.dismiss()},
        playMotion(){
            this.clearMotion()
            const live=()=>this.modal==='motion' && !this.dead && this.visible
            const distance=Math.max(1,this.sw-parseInt(this.pxMotion,10))
            const swing=right=>{
                if(!live())return
                if(this.motionMode!==2)this.motionX=right?distance:0
                if(this.motionMode!==1){
                    const start=Date.now();clearInterval(this._motionInterval)
                    this._motionInterval=setInterval(()=>{
                        if(!live()){this.clearMotion();return}
                        const t=Math.min(66,Math.max(0,Math.floor((Date.now()-start)*30/1000)))/66
                        this.motionY=Math.round(distance*(right?t:1-t))
                        if(t===1){clearInterval(this._motionInterval);this._motionInterval=null}
                    },8)
                }
                this.later('turn',()=>swing(!right),2260)
            }
            this.later('motion',()=>{if(live()){this.motionShown=true;this.later('turn',()=>swing(true),100)}},40)
        },
        aboutStyle(name){
            const stacked=this.isPortraitV || this.sw<480
            if(name==='thanks')return stacked?{height:'220px',width:'100%',marginBottom:'16px'}:{height:px(Math.max(168,this.sh-69)),width:'312px',marginRight:'16px'}
            const w=stacked?Math.min(476,this.sw-40):430
            const scale=Math.min(1,w/295,(stacked?220:this.sh-74)/216)
            if(scale>=1) return {}
            const n=v=>px(v*scale)
            const box={width:n(88),height:n(88)}
            if(name==='aboutIcon')return {...box,marginRight:n(22)}
            if(name==='aboutIconImg')return {...box,borderRadius:n(20)}
            if(name==='aboutName')return {fontSize:n(39)}
            if(name==='metaValue')return {fontSize:n(20)}
            if(name==='metaItem')return {marginLeft:n(18),marginRight:n(18)}
            return {marginTop:n(10)}
        },
        cardStyle(i){
            const portrait=this.isPortraitV, base=Math.max(220,Math.min(320,Math.round(this.sw*0.26)))
            const w=portrait? Math.min(500,this.sw-16) : (i===4?base*2+328:base)
            const h=portrait? (i===4?620:260) : Math.min(310,Math.max(195,this.sh-45))
            const flexDirection=i===4 && !portrait && this.sw>=480?'row':'column'
            return {width:px(w),height:px(h),flexDirection,marginRight:portrait?'0px':'8px',marginBottom:portrait?'8px':'0px',opacity:this.shown>i?1:0.88,transform:this.shown>i?'translateY(0px)':'translateY(5px)'}
        },
        later(name,fn,ms){
            if (!this._jobs || this.dead) return
            clearTimeout(this._jobs[name])
            this._jobs[name]=setTimeout(()=>{if (!this.dead) fn()},ms)
        },
        show(type,title,message){
            if(this.dead) return
            this.title=title;this.message=message||'';this.modal=type;this.entered=false
            this.later('sheet',()=>{this.entered=true},30)
        },
        dismiss(){if(this.modal==='powerKeyChallenge'||this.modal==='powerKeyManual')this.stopPowerKey();if(this.modal==='resetFailed')this._resetAuthorized=false;this.action='';this.modal='';this.entered=false;this.rebootChoice='';this._resetDue=0;if(this._jobs)clearTimeout(this._jobs.resetTimer)},
        openReboot(){if(this.available()){this.rebootChoice='';this.show('rebootChoice','选择重启方式')}},
        pickReboot(choice){if(this.modal==='rebootChoice'&&!this.busy&&this.visible&&!this.dead&&['softReboot','reboot'].includes(choice))this.rebootChoice=choice},
        confirmRebootChoice(){
            if(this.modal!=='rebootChoice'||this.busy||!this.visible||this.dead||!['softReboot','reboot'].includes(this.rebootChoice))return
            const choice=this.rebootChoice;this.dismiss();this.askConfirm(choice)
        },
        uploadFromResult(){
            if(this.modal!=='result'||this.checkState!=='no'||this.busy||!this.ready||this.dead||!this.visible||this.pendingFps)return
            this.dismiss()
            return this.doUploadLog()
        },
        adaptationUnsupported(title,body){this.show('unsupported',title,(body||'当前设备的控制接口尚未确认。')+'请您上传运行日志，对于功能适配有所帮助。')},
        uploadFromUnsupported(){
            if(this.modal!=='unsupported'||this.busy||!this.ready||this.dead||!this.visible||this.pendingFps)return
            this.dismiss();return this.doUploadLog()
        },
        info(title,body){this.show('info',title,body)},
        available(){return !this._resetRunning && this.ready && this.visible && !this.dead && !this.busy && !this.pendingFps && !this.modal},
        async run(name,fn){
            if(!this.available()) return
            this.busy=name;this.flash=name
            this.later('flash',()=>{this.flash=''},350)
            try { await fn() } catch(_){this.event('app.failure',{stage:'run',reason:'exception'});this.info('操作未完成','请检查设备状态后重试。')}
            finally {this.busy=''}
        },
        chooseModel(){if(this.available())this.show('model','选择机型')},
        applyModel(mode){
            this.modelMode=MODEL_MODES.includes(mode)?mode:'auto'
            authorizeModelOverride(this.modelMode)
            this.modelTitle=this.modelMode==='auto'?(this.autoClass==='未知'?'自动':'自动·'+this.autoClass):this.modelMode+'类'
            this.appliedFps=0;this.checkState='unknown';this.checkBadge=''
        },
        cancelModelWarning(){
            if(this.modal!=='modelRisk'||this.busy)return
            this.pendingModel='';this.riskLeft=5;this._riskDue=0
            if(this._jobs)clearTimeout(this._jobs.modelTimer)
            this.show('model','选择机型')
        },
        async setModel(mode){
            if(this.modal!=='model'||this.busy||!this.ready||!MODEL_MODES.includes(mode)||this.dead||!this.visible)return
            if(mode!=='auto' && mode!==this.autoClass){
                this.pendingModel=mode;this.riskLeft=5
                this.show('modelRisk','确认机型选择','当前自动识别的机型与您选择的机型型号不符，请您确认机型选择正确，否则可能导致系统破坏性风险。')
                this._riskDue=Date.now()+5000
                const tick=()=>{
                    if(this.dead||!this.visible||this.modal!=='modelRisk'||this.pendingModel!==mode)return
                    this.riskLeft=Math.max(0,Math.ceil((this._riskDue-Date.now())/1000))
                    if(this.riskLeft)this.later('modelTimer',tick,100)
                }
                this.later('modelTimer',tick,100);return
            }
            return this.commitModel(mode)
        },
        confirmModel(){
            if(this.modal!=='modelRisk'||this.busy||this.dead||!this.visible||this.riskLeft!==0||!this._riskDue||Date.now()<this._riskDue)return
            const mode=this.pendingModel
            if(!['A','B','C','D'].includes(mode))return
            this.pendingModel='';this._riskDue=0
            return this.commitModel(mode)
        },
        async commitModel(mode){
            if(this.busy||this.dead||!this.visible)return
            this.busy='model'
            try {
                const changed=effectiveModel(mode,this.autoClass)!==modelClass(this)
                const wasOn=this.persistent
                if(changed && wasOn){
                    const disabled=await setStartup(this.dir,false,this.fps,modelClass(this))
                    await this.readStartup()
                    if(!disabled){this.info('机型未更改','请先关闭原机型的开机保持。');return}
                }
                if(changed && modelClass(this)==='C' && !this.extreme)await smoothPolicy(this.dir,0,'C',false)
                const oldCls=modelClass(this)
                const beforeMode=this.modelMode
                const saved=await save(this.dir,'model_mode',mode)
                this.event('setting.change',{setting:'model_mode',before:beforeMode,after:mode,ok:saved})
                if(saved && mode!=='auto')await save(this.dir,'model_route_v110',mode)
                this.applyModel(mode);this.dismiss()
                if(this.extreme && modelClass(this)!=='C'){
                    await save(this.dir,'extreme_mode','0');this.extreme=false;this.gpuMax=0
                    await smoothPolicy(this.dir,0,oldCls,false)
                }
                if(!saved){this.info('机型仅本次有效','无法写入应用数据目录。');return}
                if(changed && wasOn){this.info('机型已更改','原机型保持已关闭，请验证帧率后重新开启。');return}
                if(this.persistent && this.savedFps)await this.recoverHold()
            }finally{this.busy=''}
            if(this._askLayout){this._askLayout=false;this.chooseLayout()}
        },
        chooseLayout(){if(this.available()) this.show('layout','选择显示模式')},
        applyLayout(mode){
            this._askLayout=!MODES.some(m=>m.id===mode)
            const m=MODES.find(x=>x.id===mode)||MODES[0]
            this.layoutMode=m.id; this.layoutLabel=m.id==='auto'?'自动':m.name.slice(0,2)
            this.isPortraitV=m.id==='auto'?this.autoPortrait:m.id==='portrait'
        },
        async setLayoutMode(mode){
            if(this.modal!=='layout'||this.busy||!MODES.some(x=>x.id===mode)) return
            this.busy='layout';const before=this.layoutMode; this.applyLayout(mode);this.dismiss()
            try {const ok=await save(this.dir,'layout_mode',mode);this.event('setting.change',{setting:'layout_mode',before,after:mode,ok});if(!ok)this.info('布局仅本次有效','无法写入应用数据目录。')} finally {this.busy=''}
        },
        enhancementTimerClear(){if(this._jobs){for(const key of ['enhancementAnimation','enhancementCard0','enhancementCard1']){clearTimeout(this._jobs[key]);this._jobs[key]=null}}},
        clearEnhancementAnimation(){this.enhancementTimerClear();this.enhancementVisible=this.enhancementExpanded?this.enhancementFeatureCount:0;this.enhancementAnimation='idle'},
        toggleEnhancements(){
            if(!this.available())return
            const next=!this.enhancementExpanded
            this.enhancementTimerClear();this.enhancementExpanded=next;this.enhancementAnimation=next?'opening':'closing'
            if(next){
                this.enhancementVisible=0
                this.later('enhancementCard0',()=>{if(this.visible&&!this.dead)this.enhancementVisible=1},24)
                this.later('enhancementCard1',()=>{if(this.visible&&!this.dead)this.enhancementVisible=this.enhancementFeatureCount},100)
            }else{
                this.enhancementVisible=Math.min(this.enhancementVisible,1)
                this.later('enhancementCard0',()=>{if(this.visible&&!this.dead)this.enhancementVisible=0},80)
            }
            this.later('enhancementAnimation',()=>{if(!this.dead&&this.visible)this.enhancementAnimation='idle'},420)
        },
        showSleepInfo(first=false){
            if(!this.available())return
            this.sleepInfoFirst=first===true
            this.sleepInfoLeft=this.sleepInfoFirst?10:3;this._sleepInfoDue=Date.now()+this.sleepInfoLeft*1000
            this.show('sleepInfo','系统休眠')
            const tick=()=>{
                if(this.modal!=='sleepInfo')return
                this.sleepInfoLeft=Math.max(0,Math.ceil((this._sleepInfoDue-Date.now())/1000))
                if(this.sleepInfoLeft)this.later('sleepInfoTimer',tick,100)
            }
            this.later('sleepInfoTimer',tick,100)
        },
        async closeSleepInfo(){
            if(this.modal!=='sleepInfo'||this.busy||this.dead||!this.visible)return
            const left=Math.max(0,Math.ceil(((this._sleepInfoDue||0)-Date.now())/1000))
            this.sleepInfoLeft=left
            if(left>0)return
            if(this.sleepInfoFirst){this.dismiss();await this.startPowerKeyChallenge();return}
            this.dismiss()
        },
        async startPowerKeyChallenge(){
            if(this.dead||!this.visible||this.powerKeyBusy)return
            this.powerKeyBusy=true;this.powerKeyState='starting';this.powerKeySaveError=false;this.powerKeyToken=''
            this.show('powerKeyChallenge','电源键功能验证测试')
            const generation=(this._powerKeyGeneration||0)+1;this._powerKeyGeneration=generation
            const live=()=>!this.dead&&this._powerKeyGeneration===generation&&this.modal==='powerKeyChallenge'
            try{
                const raw=await sh('cat /proc/sys/kernel/random/uuid'),token=raw.replace(/-/g,'')
                if(!live())return
                if(!/^[a-f0-9]{32}$/.test(token)){this.powerKeyState='error';return}
                this.powerKeyToken=token
                if(!await powerKeyPrepare(this.dir)){if(live())this.powerKeyState='error';return}
                if(!live())return
                const result=await powerKeyRun(this.dir,'start',token)
                if(!live()){await powerKeyRun(this.dir,'cancel',token);return}
                this.powerKeyState=result.ok&&['ready','waiting'].includes(result.state)?'waiting':'error'
            }catch(_){if(live())this.powerKeyState='error'}
            finally{if(this._powerKeyGeneration===generation){this.powerKeyBusy=false;if(live()&&this.visible&&this.powerKeyState==='waiting')this.pollPowerKey()}}
        },
        async pollPowerKey(){
            if(this.dead||!this.visible||this.modal!=='powerKeyChallenge'||this.powerKeyBusy||this.powerKeyState!=='waiting')return
            const token=this.powerKeyToken,generation=this._powerKeyGeneration
            this.powerKeyBusy=true
            try{
                const r=await powerKeyRun(this.dir,'status',token)
                if(this.dead||generation!==this._powerKeyGeneration||token!==this.powerKeyToken||this.modal!=='powerKeyChallenge')return
                if(r.token!==token)this.powerKeyState='error'
                else if(r.ok&&r.state==='passed')this.powerKeyState='passed'
                else if(!r.ok||!['ready','waiting'].includes(r.state))this.powerKeyState=r.state==='timeout'?'timeout':'error'
            }catch(_){if(generation===this._powerKeyGeneration)this.powerKeyState='error'}
            finally{
                if(generation===this._powerKeyGeneration){this.powerKeyBusy=false;if(this.visible&&this.modal==='powerKeyChallenge'&&this.powerKeyState==='waiting')this.later('powerKeyPoll',()=>this.pollPowerKey(),500)}
            }
        },
        stopPowerKey(){
            const token=this.powerKeyToken;this._powerKeyGeneration=(this._powerKeyGeneration||0)+1
            this.powerKeyToken='';this.powerKeyState='idle';this.powerKeyBusy=false
            if(this._jobs)clearTimeout(this._jobs.powerKeyPoll)
            if(token)powerKeyRun(this.dir,'cancel',token).catch(()=>{})
        },
        async retryPowerKey(){if(this.modal!=='powerKeyChallenge'||this.powerKeyBusy)return;this.stopPowerKey();await this.startPowerKeyChallenge()},
        openPowerKeyManual(){
            if(this.modal!=='powerKeyChallenge')return
            this.stopPowerKey();this.powerKeyManualLeft=5;this._powerKeyManualDue=Date.now()+5000
            this.show('powerKeyManual','请确认电源键正常')
            const tick=()=>{if(this.modal!=='powerKeyManual'||!this.visible||this.dead)return;this.powerKeyManualLeft=Math.max(0,Math.ceil((this._powerKeyManualDue-Date.now())/1000));if(this.powerKeyManualLeft)this.later('powerKeyManual',tick,100)}
            this.later('powerKeyManual',tick,100)
        },
        async cancelPowerKeyManual(){if(this.modal!=='powerKeyManual'||this.powerKeyBusy)return;this.dismiss();await this.startPowerKeyChallenge()},
        async confirmPowerKey(mode){
            if(this.dead||!this.visible||this.powerKeyBusy||this.resetBlocked)return
            const detected=mode==='detected'&&this.modal==='powerKeyChallenge'&&this.powerKeyState==='passed'
            const manual=mode==='manual'&&this.modal==='powerKeyManual'&&Date.now()>=this._powerKeyManualDue
            if(!detected&&!manual)return
            const generation=this._powerKeyGeneration,modal=this.modal,token=this.powerKeyToken
            this.powerKeyBusy=true
            try{
                if(detected){const r=await powerKeyRun(this.dir,'status',token);if(this.dead||generation!==this._powerKeyGeneration||this.modal!==modal)return;if(!r.ok||r.state!=='passed'||r.token!==token){this.powerKeyState='error';return}}
                if(this.dead||!this.visible||this.modal!==modal||generation!==this._powerKeyGeneration)return
                const ok=await save(this.dir,'sleep_key_verified',mode)
                if(this.dead||generation!==this._powerKeyGeneration||this.modal!==modal)return
                if(!ok){this.powerKeySaveError=true;return}
                this.sleepKeyVerified=true;this.dismiss()
            }finally{if(generation===this._powerKeyGeneration)this.powerKeyBusy=false}
        },
        async toggleSleep(){
            if(this.resetBlocked){this.info('请先完成全部还原','上次还原尚未完成，请从全部还原重试。');return}
            if(!this.available()||!this.enhancementExpanded)return
            if(!this.sleepEnabled&&!this.sleepKeyVerified){this.showSleepInfo(true);return}
            await this.run('sleep',async()=>{
                if(this.sleepAvailable===false&&typeof this.readSleep==='function')await this.readSleep()
                if(this.sleepAvailable===false){this.adaptationUnsupported('系统休眠暂不支持','当前固件的休眠链路尚未确认，已保留原系统策略。');return}
                const next=!this.sleepEnabled
                if(typeof this.updateSleep!=='function'){this.adaptationUnsupported('系统休眠暂不可用','主系统接口尚未就绪。');return}
                const ok=await this.updateSleep(next)
                if(!ok){if(typeof this.readSleep==='function')await this.readSleep();if(!['unsupported','info'].includes(this.modal))this.info('系统休眠未确认','系统没有确认新的休眠策略，请刷新状态后重试。');return}
                this.sleepEnabled=next;this.sleepState=next?'已启用':'已关闭';this.sleepAvailable=true
                this.event('setting.change',{setting:'sleep_mode',before:!next,after:next,ok:true})
            })
        },
        async showPenTipInfo(first=false){
            if(!this.available())return
            this.penTipInfoFirst=first===true;this.penTipInfoLeft=3;this._penTipInfoDue=Date.now()+3000
            this.show('penTipInfo','智能笔头')
            const tick=()=>{if(this.modal!=='penTipInfo')return;this.penTipInfoLeft=Math.max(0,Math.ceil((this._penTipInfoDue-Date.now())/1000));if(this.penTipInfoLeft)this.later('penTipInfoTimer',tick,100)}
            this.later('penTipInfoTimer',tick,100)
        },
        async closePenTipInfo(){
            if(this.modal!=='penTipInfo'||this.busy||this.dead||!this.visible)return
            if(Date.now()<this._penTipInfoDue)return
            if(!await save(this.dir,'pen_tip_seen','1')){this.info('阅读记录未保存','请检查应用数据目录后重试。');return}
            this.penTipSeen=true;this.dismiss()
        },
        async readPenTip(){
            this.penTipSeen=(await load(this.dir,'pen_tip_seen'))==='1'
            if(!this.dir||this.resetBlocked){this.penTipAvailable=false;this.penTipState='待还原';return}
            const r=await penTipRun(this.dir,'status')
            this.penTipAvailable=r.ok&&r.available===true;this.penTipEnabled=!!r.enabled
            this.penTipState=!r.ok?'读取失败':r.enabled?'已启用':r.available?'已关闭':'暂不支持'
        },
        async togglePenTip(){
            if(this.resetBlocked||!this.available()||!this.enhancementExpanded)return
            const next=!this.penTipEnabled
            if(next&&!this.penTipSeen){await this.showPenTipInfo(true);return}
            await this.run('penTip',async()=>{if(!await updatePenTipState(this,next))await this.readPenTip()})
        },
        async readEnhancementSleep(){
            if(typeof this.readSleep==='function'){
                try{await this.readSleep()}catch(_){this.sleepAvailable=false;this.sleepState='读取失败'}
            }
            this.sleepSeen=(await load(this.dir,'sleep_seen'))==='1'
            this.sleepKeyVerified=['detected','manual'].includes(await load(this.dir,'sleep_key_verified'))
        },
        async monitor(){
            if(this.polling||!this.visible||this.dead) return
            this.polling=true
            try {
                const {cores,b,gpu}=readings(await sh(MONITOR))
                if(!this.dead && this.visible){this.cores=cores; this.battery=b; this.gpuMHz=gpu}
            } finally {this.polling=false}
        },
        async readSettings(){
            const resetMarker=await sh('if [ -e '+this.dir+'/reset.pending ] || [ -L '+this.dir+'/reset.pending ]; then echo RESET_PENDING; else echo RESET_CLEAR; fi')
            this.resetBlocked=resetMarker==='RESET_PENDING'
            if(!this.ready){
                const board=await sh('get_pcba_version 2>/dev/null | head -1')
                const dt=await sh('cat /proc/device-tree/model 2>/dev/null | tr -d "\\000"')
                this._p5=board==='Almond_V0';this.autoClass=detectModel(board,dt)
                let mode=await load(this.dir,'model_mode')
                if(this.autoClass==='D' && !MODEL_MODES.includes(await load(this.dir,'model_route_v110'))){
                    mode='D';if(await save(this.dir,'model_mode',mode))await save(this.dir,'model_route_v110','D')
                }
                this.applyModel(mode)
                if(!MODEL_MODES.includes(mode) && this.dir)this.show('model','选择机型')
            }
            const record=Number(await load(this.dir,'target_fps'))
            this.savedFps=LEVELS.includes(record)?record:0
            const kb=await logKB();this.logSizeText=kb===null?'–':sizeText(kb)
            await this.readSilent()
            await this.readEnhancementSleep()
            await this.readPenTip()
            await this.readStartup()
            const native=nativeClass(modelClass(this))?probeNativeFps():null
            const actual=native && LEVELS.includes(native.fps)?native.fps:0
            if(nativeClass(modelClass(this)))this.appliedFps=actual
            if(!this.resetBlocked && !nativeSafety().blocked && !this.persistent && this.modal!=='model' && (this.extreme || (modelClass(this)==='C' && actual>=45 && actual===this.savedFps)))await smoothPolicy(this.dir,actual||this.savedFps,modelClass(this),this.extreme)
            this.fps=(!this.persistent && actual) || this.savedFps || this.fallback
        },
        async readSilent(){
            if(this.resetBlocked){this.silentAvailable=false;this.silentState='待还原';this.silent=false;return}
            const prepared=speakerControl()?await speakerPrepare(this.dir):false
            const result=prepared?await speakerRun(this.dir,'status'):{ok:false,error:'command'}
            this.silentAvailable=!!result.ok
            this.silentState=result.ok?(result.route==='blocked'?'已启用':result.route==='ready'?'已关闭':'状态异常'):(result.error==='unsupported'?'暂不支持':'读取失败')
            this.silent=result.ok&&result.route==='blocked'
            this.silentSeen=(await load(this.dir,'silent_seen'))==='1'
        },
        showSilentInfo(){
            if(!this.available())return
            this.silentInfoLeft=3;this._silentInfoDue=Date.now()+3000
            this.show('silentInfo','无声模式')
            const tick=()=>{
                if(this.modal!=='silentInfo')return
                this.silentInfoLeft=Math.max(0,Math.ceil((this._silentInfoDue-Date.now())/1000))
                if(this.silentInfoLeft)this.later('silentInfoTimer',tick,100)
            }
            this.later('silentInfoTimer',tick,1000)
        },
        async closeSilentInfo(){
            if(this.modal!=='silentInfo'||this.busy||this.dead||!this.visible||this.silentInfoLeft>0||Date.now()<this._silentInfoDue)return
            if(!await save(this.dir,'silent_seen','1')){this.info('阅读记录未保存','请检查应用数据目录后重试。');return}
            this.silentSeen=true;this.dismiss()
        },
        async toggleSilent(){
            if(this.resetBlocked){this.info('请先完成全部还原','上次还原尚未完成，请从全部还原重试。');return}
            if(!this.available())return
            if(!this.silentSeen){this.showSilentInfo();return}
            await this.run('silent',async()=>{
                if(!this.silentAvailable){await this.readSilent();if(!this.silentAvailable){this.adaptationUnsupported(this.silentState==='暂不支持'?'无声模式暂不支持':'无声状态未确认','设备声卡或控制接口尚未确认，请勿猜测开关状态。');return}}
                const next=!this.silent
                if(!await speakerPrepare(this.dir)){this.info('无声模式不可用','无法准备控制资源。');return}
                const result=await speakerRun(this.dir,next?'disable':'restore')
                if(!result.ok||result.route!==(next?'blocked':'ready')){await this.readSilent();this.adaptationUnsupported('无声模式未确认',result.error==='unsupported'?SILENT_UNSUPPORTED:'未取得预期扬声器状态，请刷新后重试。');return}
                const saved=await save(this.dir,'silent_mode',next?'1':'0')
                if(!saved){await this.readSilent();this.info('无声模式未保存','本次扬声器状态已改变，但开机设置未写入。请刷新后重试。');return}
                this.silent=next;this.silentState=next?'已启用':'已关闭'
                this.event('setting.change',{setting:'silent_mode',before:!next,after:next,ok:true})
                if(this.persistent){
                    const holdOk=await setStartup(this.dir,nativeSafety().blocked?next:true,this.fps,modelClass(this))
                    if(!holdOk)this.info('无声模式已更改','开机保持尚未确认，请点刷新状态后重试。')
                }
                await this.readStartup()
            })
        },
        toggleExtreme(){
            if(this.resetBlocked){this.info('请先完成全部还原','上次还原尚未完成，请从全部还原重试。');return}
            if(!this.available())return
            if(modelClass(this)==='D'){this.adaptationUnsupported('暂不支持类',D_CLASS_DESCRIPTION);return}
            if(modelClass(this)!=='C'){this.info('极致模式不可用','该功能仅在C类设备上生效，在AB类设备上使用并无增益。');return}
            if(this.extreme)return this.run('extreme',()=>this.updateExtreme(false))
            this.askConfirm('extreme')
        },
        async updateExtreme(on){
            const cls=modelClass(this), dir=this.dir
            if(on && nativeSafety().blocked){this.info('当前固件暂不可调帧',nativeFailureMessage());return false}
            if(on && cls!=='C'){this.info('极致模式不可用','该功能仅在C类设备上生效，在AB类设备上使用并无增益。');return false}
            if(on){
                this.gpuMax=await gpuCeiling(dir)
                if(!this.gpuMax){this.info('极致模式不可用','未找到可控的 GPU 频率和温度接口。');return false}
                if(!this.savedFps && !await save(dir,'target_fps',String(this.fps))){this.info('设置未保存','请检查存储状态。');return false}
            }
            const before=this.extreme
            const saved=await save(dir,'extreme_mode',on?'1':'0')
            this.event('setting.change',{setting:'extreme_mode',before,after:on,ok:saved})
            if(!saved){this.info('设置未保存','请检查应用数据目录。');return false}
            this.extreme=on
            const ok=await smoothPolicy(dir,this.fps,cls,on)
            await this.readStartup()
            if(!ok){this.info('设置已保存','当前 GPU 策略未确认，请点刷新状态。');return false}
            return true
        },
        async readStartup(){
            const s=await startup(this.dir)
            const savedExtreme=(await load(this.dir,'extreme_mode'))==='1'
            this.extreme=savedExtreme && modelClass(this)==='C'
            if(savedExtreme && !this.extreme && !nativeSafety().blocked)await save(this.dir,'extreme_mode','0')
            if(!nativeSafety().blocked && this.extreme && !this.gpuMax)this.gpuMax=await gpuCeiling(this.dir)
            this.persistent=!!s && s.active && (modelClass(this)!=='D'||this.silent)
            this.hasHook=!!s && s.match==='1/1'
            if(s&&!this.resetBlocked&&!this._penTipBootReconciled&&typeof syncPenTipBoot==='function'){
                if(!await syncPenTipBoot(this.dir,s.active&&(await load(this.dir,'pen_tip_mode'))==='1')){
                    this.persistNote='智能笔头开机入口未同步，请刷新重试';return
                }
                this._penTipBootReconciled=true
            }
            this.event('startup.inspect',{hook:this.hasHook,enabled:this.persistent,stage:'hook',ok:!!s})
            this.persistState=modelClass(this)==='D'&&!this.silent?'暂不支持':!s?'未知':this.persistent?(this.hasHook?'已开启':'本次开启'):'已关闭'
            this.persistNote=nativeSafety().blocked&&this.silent?'开机仅恢复无声模式；帧率暂不支持':modelClass(this)==='D'?D_CLASS_DESCRIPTION:!s?'无法核实开机入口':!this.persistent?'开机不应用，保留已选设置':!this.hasHook?'缺少开机入口，请刷新':modelClass(this)==='C'?'开机恢复时会短暂显示恢复页':this.silent?'开机恢复帧率及无声模式':this.extreme?'开机恢复帧率和极致模式':'开机恢复已保存的设置'
        },
        refresh(){return this.run('refresh',async()=>{await this.readSettings(); if(!this.dead&&this.visible)await this.recoverHold();await this.monitor()})},
        togglePersist(){return this.run('hold',async()=>{
            if(this.resetBlocked){this.info('请先完成全部还原','上次还原尚未完成，请从全部还原重试。');return}
            const next=!this.persistent
            if(next && !this.silent && (nativeSafety().blocked || (nativeClass(modelClass(this)) && !nativeSafety().allowed))){this.info('当前固件暂不可调帧',nativeFailureMessage());return}
            if(next && this.retired){this.info('已停止适配',this.retired+' 不支持无感调帧。');return}
            if(next && !this.silent && modelClass(this)==='C' && this.autoClass!=='C' && !nativeSafety().override){this.info('无法注册开机恢复','当前固件不支持此恢复方式，手动切档仍可使用。');return}
            this.stage='8%'
            this.show('wait',next?'正在设置开启':'正在设置关闭',next?'正在开启开机自动应用，请稍候…':'正在关闭开机自动应用，请稍候…')
            this._persistProgress=(this._persistProgress||0)+1
            const progress=this._persistProgress
            const pulse=()=>{
                if(this.dead||this._persistProgress!==progress||this.busy!=='hold'||this.modal!=='wait')return
                this.stage=Math.min(92,parseFloat(this.stage||'8')+Math.max(1,(94-parseFloat(this.stage||'8'))/7))+'%'
                this.later('persistProgress',pulse,180)
            }
            this.later('persistProgress',pulse,180)
            let ok=false
            try{ok=await setStartup(this.dir,next,this.fps,modelClass(this))}
            finally{this._persistProgress++;if(this._jobs)clearTimeout(this._jobs.persistProgress)}
            this.event('startup.change',{enabled:next,model:modelClass(this),fps:this.fps,stage:'persist',ok})
            if(this._journal)await this._journal.flush()
            if(this.dead)return
            if(ok && next){this.savedFps=this.fps;this.appliedFps=this.fps}
            await this.readStartup()
            if(!this.visible){if(this.modal==='wait')this.dismiss();return}
            if(!ok || this.persistent!==next)this.info('设置未完成','请检查帧率接口和应用私有目录状态。')
            else if(this.modal==='wait'){this.stage='100%';this.dismiss()}
        })},

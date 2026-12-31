const ProbeDriver={
    data(){return {flip:false}},
    mounted(){this._redrawTimer=setInterval(()=>{this.flip=!this.flip},16)},
    methods:{stop(){if(this._redrawTimer){clearInterval(this._redrawTimer);this._redrawTimer=null}}},
    beforeDestroy(){this.stop()},
    render(h){return h('div',{style:{position:'absolute',top:'6px',left:'6px',width:'6px',height:'6px',opacity:0.06,backgroundColor:this.flip?'#e8eaee':'#8e96a5'}})}
}
const px = n => Math.round(n)+'px'
export default {
    components:{
        ProbeDriver,
        RailMeter:{
            props:['ink','vertical'],
            render(h){
                const v=this.vertical,i=this.ink,axis=v?'Y':'X',span=v?22:28
                const track={position:'relative',flexShrink:0,width:v?'4px':'28px',height:v?'22px':'4px',borderRadius:'2px',backgroundColor:'#c6d3e6'}
                // A layout pass can clamp an in-flight overshoot on Falcon. Only transform during motion.
                const base=i.rest+'px'
                const slide={position:'absolute',top:'0px',left:'0px',width:v?'4px':base,height:v?base:'4px',
                    overflow:'visible',transform:'translate'+axis+'('+i.position+'px)'}
                const thumb={width:'100%',height:'100%',borderRadius:'2px',backgroundColor:i.rest===span?'#95abc9':'#315da8',
                    transformOrigin:'0% 0%',transform:'scale'+axis+'('+(i.length/i.rest)+')'}
                return h('div',{style:track},[h('div',{style:slide},[h('div',{style:thumb})])])
            }
        },
        RailSurface:{
            props:['ink','vertical'],
            render(h){
                const v=this.vertical,i=this.ink,origin=i.pivot+'px'
                const style={transformOrigin:v?'50% '+origin:origin+' 50%',transform:'scale'+(v?'Y':'X')+'('+i.zoom+')'}
                return h('div',{style},this.$slots.default)
            }
        }
    },
    data() {
        return {
            dir:'', ready:false, recoveryMode:false,recoveryBusy:false,recoveryStage:'',recoveryDetails:'',recoveryDataWritable:false,recoveryIdentityReady:false,recoveryReadOnly:false,repairConfirmed:false,resetReport:null, initError:'', _initFailed:false, _startupCancelled:false, _startupToken:0, visible:true, dead:false, session:0, polling:false, clockNow:Math.floor(Date.now()/60000)*60000,
            appVersion:APP_VERSION, release:RELEASE, aboutIcon:aboutIconImg,
            art:{
                tools:typeof uiToolsImg==='undefined'?'':uiToolsImg,
                keep:typeof uiKeepImg==='undefined'?'':uiKeepImg,
                dial:typeof uiDialImg==='undefined'?'':uiDialImg,
                layout:typeof uiLayoutImg==='undefined'?'':uiLayoutImg,
                model:typeof uiModelImg==='undefined'?'':uiModelImg,
                lab:typeof uiLabImg==='undefined'?'':uiLabImg,
                gauge:typeof uiGaugeImg==='undefined'?'':uiGaugeImg,
                orbit:typeof uiOrbitImg==='undefined'?'':uiOrbitImg,
            },
            startupScreen:true,startupPhase:'enter',startupLogo:false,startupCharsShown:0,startupEntryDone:false,
            startupTitleChars:['笔','上','调','度'],startupByChars:['b','y',' ','V','F','e','a','r','I','E'],
            credits:[{name:'56dz',detail:'适配了X6P等一系列B类设备，并对P5等C类设备帧率调节路径实现有重要帮助'},{name:'Magniswan',detail:'为无声模式实现提供了基础框架'},{name:'nval',detail:'PB浏览器项目证明了P5上能够实现APP内60帧，渲染路径对于本项目有启发性'},{name:'小恒',detail:'OpenFalcon 项目证明了 P5上可以实现一定体系下的60帧，源码对于掌握P5的渲染流程有着重要帮助'}],
            internalActive:false,internalStopping:false,internalEndpoint:'',internalStatus:'未开启',internalRemaining:0,internalBusy:false,
            assistConnected:false,assistPending:false,assistCode:'',assistStatus:'未连接',assistRemaining:0,assistBusy:'',assistProgress:8,assistFeedback:'',
            rebootChoice:'',resetLeft:10,resetBlocked:false,resetStep:'',
            sceneX:0,sceneY:0,sceneShown:false,sceneSpring:false,
            motionStats:'',motionRates:'',motionShown:false,motionMode:0,motionX:0,motionY:0,
            pendingModel:'',riskLeft:5,modelMode:'auto',autoClass:'未知',modelTitle:'自动',
            railInk:{position:0,rest:12,length:12,pivot:0,zoom:1},
            layoutMode:'auto', layoutLabel:'自动', layouts:MODES, isPortraitV:false,
            sw:936, sh:280, autoPortrait:false, shown:0, entered:false,
            touchGainEnabled:false,touchGainAvailable:false,touchGainState:'已关闭',touchGainSeen:false,touchGainInfoLeft:3,touchGainFactor:2.9,touchGainDraftTenths:29,touchGainFactorError:'',touchGainOff:typeof touchGainOffImg!=='undefined'?touchGainOffImg:'',touchGainOn:typeof touchGainOnImg!=='undefined'?touchGainOnImg:'',
            enhancementExpanded:false, enhancementAnimation:'idle', enhancementVisible:0,
            sleepEnabled:false,sleepState:'读取中',sleepAvailable:false,sleepSeen:false,sleepInfoLeft:3,sleepNativeStatus:null,sleepCompatibility:null,
            penTipEnabled:false,penTipState:'已关闭',penTipAvailable:false,penTipSeen:false,penTipInfoLeft:3,penTipOn:penTipOnImg,penTipOff:penTipOffImg,
            statusTouchOff:typeof statusTouchOffImg!=='undefined'?statusTouchOffImg:'',statusTouchOn:typeof statusTouchOnImg!=='undefined'?statusTouchOnImg:'',statusSpeakerOff:statusSpeakerOffImg,statusSpeakerOn:statusSpeakerOnImg,statusSleepOff:statusSleepOffImg,statusSleepOn:statusSleepOnImg,statusTipOff:statusTipOffImg,statusTipOn:statusTipOnImg,
            options:[LEVELS.slice(0,3),LEVELS.slice(3)], fps:30, fallback:30,
            silent:false,silentRequested:null,silentRuntimeConfirmed:false,silentCheckedAt:0,silentSeen:false,silentAvailable:false,silentState:'读取中',silentInfoLeft:3,speakerMuted:speakerMutedImg,speakerOpen:speakerOpenImg,sleepSunOn:sleepSunOnImg,sleepSunOff:sleepSunOffImg,enhancementChevron:enhancementChevronImg,
            pendingFps:0, selectedFps:0, pickRevision:0, appliedFps:0, savedFps:0, retired:'', hasHook:false,
            extreme:false,gpuMax:0,persistent:false, persistState:'读取中', persistNote:'点击开关更改启动设置',
            gpuMHz:'–',cores:[], battery:readings('').b, metrics:[{k:'temp',t:'温度',u:'℃'},{k:'voltage',t:'电压',u:'V'},{k:'current',t:'电流',u:'mA'}],
            popup:{modal:'',phase:'idle',epoch:0,action:'',title:'',message:'',busy:'',choice:''},
            busy:'', flash:'', modal:'', title:'', message:'', action:'',
            checkState:'unknown', checkBadge:'', t10:'–', t60:'–', ratio:'–', driveOn:false,driveFlip:false,stage:'8%',
            annTime:'',annText:'',annLoading:false,annIsNew:false,annError:'',autoChecked:false,
            uploadText:HINT, suppText:'',imeHint:'',restoreError:false
        }
    },
    watch:{
        railEvents(){this.alignRail()},
        popupRequest(){this.syncPopup()},
        visible(value){if(!value)this.clearPopup()},
        dead(value){if(value)this.clearPopup()},
        startupScreen(value){if(value)this.clearPopup()},
        message(value){if(this.popup.modal===this.modal&&this.popup.phase!=='out')this.popup.message=value},
        rebootChoice(value){if(this.popup.modal===this.modal&&this.popup.phase!=='out')this.popup.choice=value}
    },
    computed:{
        popupRequest(){
            if(!this.visible||this.dead||this.startupScreen||!this.modal)return ''
            if(this.modal==='assist')return this.assistBusy?'assistWait/'+this.assistBusy:''
            if(['motion','scene','internalDebug'].includes(this.modal))return ''
            return this.modal+'/'+this.title
        },
        modalFrame(){return !!this.popup.modal&&this.popup.modal!=='assistWait'},
        popupCancelAction(){
            return {layout:'dismiss',model:'dismiss',motionMenu:'dismiss',rebootChoice:'dismiss',
                confirm:'dismiss',touchGainSettings:'dismiss',startupFailed:'dismiss',resetFailed:'dismiss',
                info:'dismiss',unsupported:'dismiss',result:'dismiss',modelRisk:'modelRisk'}[this.popup.modal]||''
        },
        selectionBackdropVisible(){return !!this.popupCancelAction},
        popupShell(){return this.popup.phase==='out'?'sheetOut':this.popup.phase==='in'?'entered':''},
        popupContent(){return this.popup.phase==='out'?'contentOut':this.popup.phase==='in'?'contentIn':''},
        popupVeil(){return this.popup.phase==='out'?'veilOut':this.popup.phase==='in'?'veilFull':''},
        startupGeometry(){
            const w=Math.max(200,this.sw),h=Math.max(200,this.sh),stacked=w<650||h>w*1.15
            const scale=stacked?Math.min(1.35,(w-32)/340,(h-52)/390):Math.min(1.35,(w-64)/650,(h-52)/210)
            const s=Math.max(0.35,scale),logo=128*s,gap=(stacked?24:42)*s,main=stacked?300*s:414*s
            const bodyW=stacked?Math.max(logo,main):logo+gap+main,mainH=170*s,bodyH=stacked?logo+gap+mainH:Math.max(logo,mainH)
            return {w,h,stacked,s,logo,gap,main,mainH,bodyW,bodyH,left:(w-bodyW)/2,top:Math.max(40,(h-bodyH)/2+10*s)}
        },
        startupScreenStyle(){return {width:px(this.sw),height:px(this.sh),opacity:this.startupPhase==='exit'?0:1,transform:this.startupPhase==='exit'?'translateY('+px(-Math.min(this.sh*0.15,78))+') scale(1.04)':'translateY(0px) scale(1)'}},
        startupVersionStyle(){const g=this.startupGeometry;return {left:px(Math.max(20,22*g.s,this.sh>this.sw?this.sw*0.1:0)),top:px(Math.max(10,14*g.s)),fontSize:px(Math.max(10,13*g.s))}},
        startupBodyStyle(){const g=this.startupGeometry;return {left:px(g.left),top:px(g.top),width:px(g.bodyW),height:px(g.bodyH),flexDirection:g.stacked?'column':'row'}},
        startupLogoStyle(){const g=this.startupGeometry;return {width:px(g.logo),height:px(g.logo),borderRadius:px(28*g.s),marginRight:g.stacked?'0px':px(g.gap),marginBottom:g.stacked?px(g.gap):'0px',opacity:this.startupLogo?1:0,transform:this.startupLogo?'translateY(0px) scale(1)':'translateY('+px(24*g.s)+') scale(0.78)'}},
        startupMainStyle(){const g=this.startupGeometry;return {width:px(g.main),height:px(g.mainH)}},
        startupTitleStyle(){const g=this.startupGeometry;return {height:px(60*g.s),justifyContent:g.stacked?'center':'flex-start'}},
        startupByStyle(){const g=this.startupGeometry;return {height:px(40*g.s),justifyContent:g.stacked?'center':'flex-start'}},
        startupProgressStyle(){const g=this.startupGeometry;return {width:px(g.main),height:px(Math.max(5,8*g.s)),borderRadius:px(5*g.s),marginTop:px(15*g.s)}},
        startupStatusStyle(){const g=this.startupGeometry;return {fontSize:px(Math.max(10,13*g.s)),lineHeight:px(Math.max(14,20*g.s)),marginTop:px(10*g.s),textAlign:g.stacked?'center':'left'}},
        startupVersion(){return 'Ver'+this.appVersion+' / '+String(this.release).split('-').map(v=>String(Number(v))).join('.')},
        startupStatus(){return parseFloat(this.stage)>=75?'马上就好':'正在读取数据'},
        desktopReloadWarning(){return DESKTOP_RELOAD_WARNING},
        rebootOptionStyle(){const space=Math.max(126,Math.min(300,this.sh-124));return {height:px(Math.max(64,Math.floor((space-16)/2))),marginBottom:'8px'}},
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
        headerBrandVisible(){return this.sw*(this.sh>this.sw?0.82:1)>=(this.isPortraitV?310:462)},
        railCompactBrand(){return this.isPortraitV&&this.sw*(this.sh>this.sw?0.82:1)<360},
        headerInlineWidth(){
            // Reserve the widest displayed values, not a generic phone width:
            // four icons + 10.0x, 60 FPS, 100% and 23:59. Keep real narrow-screen
            // fallback while allowing the 568px Y03 canvas inside its R corners.
            const compact=this.sw<320,small=this.sw<490
            const icon=compact?14:16,gap=compact?2:this.sw<650?4:7
            const group=4*(icon+gap)+8+34
            const fps=(this.sw>=370?24:0)+42+(this.sw<650?14:18)+(this.sw<650?6:10)
            const meta=(small?17:22)+(small?24:32)+(small?30:40)+2*(small?5:8)+15
            return group+fps+meta+6
        },
        headerTwoLines(){
            const free=parseInt(this.barStyle.width)-(this.headerBrandVisible?124:0)
            return this.statusBarStacked&&free<this.headerInlineWidth
        },
        headerReadoutStyle(){return {fontSize:px(this.sw<490?11:13),marginLeft:px(this.sw<490?5:8)}},
        headerBatteryStyle(){return {width:px(this.sw<490?17:22)}},
        headerStatusStyle(){return {flexDirection:this.headerTwoLines?'column':'row',alignItems:this.headerTwoLines?'flex-end':'center',justifyContent:'center'}},
        headerMetaStyle(){return this.headerTwoLines?{marginTop:'3px',alignSelf:'flex-end',justifyContent:'flex-end'}:{marginTop:'0px'}},
        touchGainFactorText(){return Number(this.touchGainFactor||2.9).toFixed(1)+'x'},
        fpsTickCount(){return ({10:2,20:4,30:6,40:8,50:10,60:12})[this.selectedFps||this.fps]||0},
        headerStatusIconStyle(){const compact=this.sw<320&&this.enhancementFeatureCount>3;return {width:px(compact?14:16),height:px(compact?14:16),marginLeft:px(compact?2:this.sw<650?4:7),position:'relative'}},
        headerFpsStyle(){return {height:px(this.sw<650?22:25),lineHeight:px(this.sw<650?18:21),fontSize:px(this.sw<650?11:12),marginLeft:px(this.sw<650?6:10),paddingLeft:px(this.sw<650?7:9),paddingRight:px(this.sw<650?7:9)}},
        clockText(){const d=new Date(this.clockNow);return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')},

        silentDescription(){return SILENT_WARNING},
        silentWarning(){return SILENT_WARNING_RED},
        silentIconStyle(){
            const size=this.isPortraitV?(this.sw>=400?62:40):Math.min(76,Math.max(42,this.enhancementDimension.height-132))
            return {width:px(size),height:px(size)}
        },
        // One scroller. Three panels and a half-width portal fill a pen display.
        panelSize(){
            const across=Math.max(216,Math.min(320,2*Math.floor((this.sw-40)/7)))
            const high=Math.max(156,Math.min(310,this.sh-this.headerHeight-8))
            const width=this.isPortraitV?Math.min(540,this.sw-24):across
            return {width,height:this.isPortraitV?260:high,short:!this.isPortraitV&&high<211}
        },
        enhancementDimension(){
            const s=this.panelSize
            return {width:this.isPortraitV?s.width:s.width/2,height:this.isPortraitV?s.height/2:s.height}
        },
        featureLabelStyle(){
            if(!this.isPortraitV||this.sw<312)return {}
            return {position:'absolute',left:px(this.sw>=400?98:58),top:'35px',fontSize:px(this.sw>=400?19:14)}
        },
        featureLinkStyle(){
            if(!this.isPortraitV||this.sw<312)return {}
            return {position:'absolute',left:px(this.sw>=400?98:58),top:'64px',fontSize:px(this.sw>=400?14:11)}
        },
        orbitStyle(){
            const d=this.enhancementDimension, anchor=this.enhancementArrowAnchorStyle
            const side=this.isPortraitV?Math.min(220,d.width*0.48):d.width*1.19
            return {width:px(side),height:px(side),left:px(parseInt(anchor.left)+(parseInt(anchor.width)-side)/2),top:px(parseInt(anchor.top)+(parseInt(anchor.height)-side)/2),transform:this.enhancementExpanded?'rotate(102deg) scale(1.16)':'rotate(0deg) scale(1)'}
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
        enhancementFeatures(){return [{id:'silent',title:'无声模式'},{id:'sleep',title:'系统休眠'},{id:'penTip',title:'智能笔头'},{id:'touchGain',title:'触控增强'}]},
        enhancementFeatureCount(){return this.enhancementFeatures.length},
        enhancementEntryStyle(){
            const d=this.enhancementDimension
            return {width:px(d.width),height:px(d.height),marginRight:this.isPortraitV?'0px':'8px',marginBottom:this.isPortraitV?'8px':'0px',padding:'10px',opacity:this.shown>1?1:0.74,transform:this.shown>1?'translateY(0px)':'translateY(16px)'}
        },
        enhancementCardsStyle(){
            const d=this.enhancementDimension, open=this.enhancementExpanded
            return {width:px(this.isPortraitV?d.width:(open?d.width*this.enhancementFeatureCount+8*(this.enhancementFeatureCount-1):0)),height:px(this.isPortraitV?(open?d.height*this.enhancementFeatureCount+8*(this.enhancementFeatureCount-1):0):d.height),overflow:'hidden',opacity:open?1:0,flexDirection:this.isPortraitV?'column':'row'}
        },
        enhancementWrapStyle(){
            const d=this.enhancementDimension, open=this.enhancementExpanded
            return {width:px(this.isPortraitV?d.width:(open?d.width*(this.enhancementFeatureCount+1)+8*this.enhancementFeatureCount:d.width)),height:px(this.isPortraitV?(open?d.height*(this.enhancementFeatureCount+1)+8*this.enhancementFeatureCount:d.height):d.height),flexDirection:this.isPortraitV?'column':'row',flexShrink:0,transitionProperty:'width,height',transitionDuration:'350ms',transitionTimingFunction:'cubic-bezier(0.22,0.78,0.18,1)',marginRight:this.isPortraitV?'0px':'8px',marginBottom:this.isPortraitV?'8px':'0px'}
        },
        sleepDescription(){return typeof SLEEP_WARNING!=='undefined'?SLEEP_WARNING:'启用=禁用原厂休眠，阻止自动降暗、息屏、Wi-Fi / 蓝牙休眠、系统深睡及休眠后的自动关机策略。'},
        sleepWarning(){return typeof SLEEP_WARNING_RED!=='undefined'?SLEEP_WARNING_RED:'持续运行可能增加耗电和发热，请关注电量与设备温度。'},
        sleepWarningStyle(){return {fontSize:px(Math.max(17,Math.min(23,this.sw/24))*0.75),lineHeight:px(Math.max(25,Math.min(34,this.sw/16))) }},
        temporarilyUnsupported(){return modelClass(this)==='D'},
        assistActionsStyle(){return {flexDirection:!this.isPortraitV&&this.sw>=650&&this.sh<=320?'row':'column',width:'100%'}},
        assistButtonStyle(){const row=!this.isPortraitV&&this.sw>=650&&this.sh<=320;return {width:row?px(Math.min(174,Math.floor((Math.min(this.sw-32,880)*0.54-44)/2))):'100%',height:px(this.sh<=300?46:56),marginLeft:row?'5px':'0px',marginRight:row?'5px':'0px'}},
        assistCompact(){return this.sh<=300&&this.sw<650},
        assistDetailStyle(){
            const row=!this.isPortraitV&&this.sw>=650,w=Math.min(this.sw-32,880)
            return {width:px(row?Math.floor(w*0.43):Math.min(w,430)),margin:this.assistCompact?'2px':'6px',padding:this.assistCompact?'6px':'14px'}
        },
        assistControlStyle(){return {padding:this.assistCompact?'2px 8px':'10px',width:!this.isPortraitV&&this.sw>=650?'54%':'100%'}},
        assistHeaderStyle(){return this.assistCompact?{height:'40px'}:{}},
        assistClock(){const n=Math.max(0,this.assistRemaining||0);return Math.floor(n/60)+'分'+String(n%60).padStart(2,'0')+'秒'},
        assistBodyStyle(){return {width:px(Math.min(this.sw-32,880)),flexDirection:!this.isPortraitV&&this.sw>=650?'row':'column'}},
        assistCodeStyle(){return {fontSize:px(Math.min(72,Math.max(28,(this.sw-86)/(!this.isPortraitV&&this.sw>=650?16:7))))}},
        assistRemainingStyle(){return {width:Math.min(100,Math.max(0,this.assistRemaining/72))+'%'}},
        frameKind(){return this.popup.modal||this.modal},
        frameAction(){return this.popup.modal?this.popup.action:this.action},
        dialogAccent(){
            if(['resetFailed','startupFailed','modelRisk','confirm'].includes(this.frameKind))return 'warningBar'
            if(['unsupported','rebootChoice'].includes(this.frameKind))return 'amberBar'
            return ''
        },
        coreTileStyle(){
            const room=this.panelSize.height-120
            return {height:px(Math.max(17,Math.min(36,Math.floor(room/this.coreRows.length)-3))),flexDirection:this.coreRows.length>2?'row':'column'}
        },
        gpuTileStyle(){return {height:px(Math.max(45,(parseInt(this.coreTileStyle.height)+3)*this.coreRows.length-3))}},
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
        barStyle(){const inset=this.sh>this.sw?Math.round(this.sw*0.09):10;return {width:px(Math.max(0,this.sw-inset*2)),marginLeft:px(inset),height:px(this.headerHeight),justifyContent:this.headerBrandVisible?'space-between':'center'}},
        aboutWidth(){
            const base=Math.max(220,Math.min(320,Math.round(this.sw*0.26)))
            return this.isPortraitV?Math.min(500,this.sw-16):base*2+328
        },
        railHintText(){
            const free=parseInt(this.barStyle.width)-(this.headerBrandVisible?108:0)-(this.headerTwoLines?218:this.sw>=650?392:366)
            return free>=(this.isPortraitV?108:132)
        },
        railHintStyle(){return {marginRight:this.headerBrandVisible?'0px':'8px'}},
        railAxis(){return this.isPortraitV?'y':'x'},
        railActive(){return this.visible&&!this.dead&&!this.startupScreen&&!this.modal&&!this.popup.modal},
        railViewport(){return parseInt(this.railStyle[this.isPortraitV?'height':'width'])},
        railContent(){
            const dim=this.isPortraitV?'height':'width',gap=this.isPortraitV?'marginBottom':'marginRight'
            const span=s=>parseInt(s[dim])+parseInt(s[gap])
            return 4*span(this.cardStyle(0))+span(this.enhancementWrapStyle)+span(this.cardStyle(4))
        },
        railRange(){return Math.max(0,this.railContent-this.railViewport)},
        railLimit(){
            if(!this.railRange||this.railViewport<=0)return 0
            const view=this.railViewport
            return this.isPortraitV?Math.min(300,Math.round(view*0.26)):Math.min(300,Math.round(view/3))
        },
        railPull(){return px(this.railActive?this.railLimit:0)},
        railFling(){
            if(!this.railActive||!this.railLimit)return '0px'
            return px(this.isPortraitV?Math.min(200,this.railViewport*0.38):this.railLimit*2/3)
        },
        railEvents(){
            // A different axis, geometry or lifecycle invalidates callbacks held by the old view.
            const state={axis:this.railAxis,active:this.railActive,view:this.railViewport,content:this.railContent,phase:this.enhancementAnimation}
            state.move=e=>this.readRail(state,e,false)
            state.end=e=>this.readRail(state,e,true)
            return state
        },
        railStyle(){
            const w=this.isPortraitV?Math.max(this.panelSize.width,this.aboutWidth):this.sw-16
            const available=Math.max(0,this.sh-this.headerHeight-8)
            const h=this.isPortraitV?available:Math.min(310,available)
            return {width:px(w),height:px(h),left:px((this.sw-w)/2),top:px(this.headerHeight+(available-h)/2),flexDirection:this.isPortraitV?'column':'row'}
        },
        railBox(){
            const s=this.railStyle
            return {width:s.width,height:s.height,flexShrink:0,flexDirection:s.flexDirection}
        },
        stripStyle(){return this.isPortraitV?{flexDirection:'column',alignItems:'center'}:{flexDirection:'row'}},
        tapSize(){return {height:px(this.isPortraitV?42:Math.max(27,Math.min(42,Math.floor((this.panelSize.height-113)/3))))}},
        chargeStyle(){return {width:(Number(this.battery.capacity)||0)+'%'}},
        sheetStyle(){return {width:px(Math.min(this.frameAction==='extreme'?500:this.frameKind==='ann'?680:this.frameKind==='model'?488:this.frameKind==='modelRisk'?428:this.frameKind==='silentInfo'||this.frameKind==='penTipInfo'||this.frameKind==='sleepInfo'||this.frameKind==='touchGainInfo'||this.frameKind==='touchGainSettings'||this.frameKind==='rebootChoice'||(this.frameKind==='confirm'&&['reset','softReboot'].includes(this.frameAction))?500:340,this.sw-18))}},
        modelChoiceStyle(){return {height:px(this.sw<440?80:Math.max(39,Math.min(48,Math.floor((this.sh-74)/4)-4)))}},
        bodyStyle(){
            if(this.frameKind==='rebootChoice')return {height:px(Math.max(144,Math.min(300,this.sh-124)))}
            if(this.frameKind==='confirm'&&['reset','softReboot'].includes(this.frameAction))return {height:px(Math.min(160,Math.max(56,this.sh-(this.frameAction==='reset'?171:124))))}
            if(this.frameKind==='motionMenu')return {height:px(98)}
            if(this.frameKind==='model')return {height:px(Math.min(this.sw<440?336:218,this.sh-90))}
            if(this.frameKind==='modelRisk')return {height:px(Math.min(this.sw<390?150:100,this.sh-122))}
            if(['silentInfo','penTipInfo','sleepInfo','touchGainInfo'].includes(this.frameKind))return {height:px(Math.min(226,Math.max(70,this.sh-126)))}
            if(this.frameKind==='startupFailed')return {height:px(Math.min(130,Math.max(32,this.sh-173)))}
            if(this.frameKind==='result')return {height:px(Math.min(96,Math.max(38,this.sh-166)))}
            if(this.frameKind==='confirm' && this.frameAction==='extreme')return {height:px(Math.min(124,this.sh-124))}
            const space=this.sh- (this.frameKind==='layout'||this.frameKind==='wait'?85:125)
            const wanted=({layout:147,ann:250,note:130,result:95,confirm:62,wait:60,info:80})[this.frameKind]||80
            return {height:px(Math.min(wanted, Math.max(56,space)))}
        }
    },
    methods:{
        ...(typeof RECOVERY_METHODS==='undefined'?{}:RECOVERY_METHODS),
        alignRail(){
            const s=this.railEvents,old=this._railSample
            const continuing=old&&old.axis===s.axis
            const offset=continuing?old.offset:0
            if(this._jobs){clearTimeout(this._jobs.railLayout);delete this._jobs.railLayout}
            const dom=this.$page&&this.$page.$dom
            const resizing=continuing&&s.active&&s.phase!=='idle'&&dom&&typeof dom.getComponentRect==='function'
            this.paintRail(s,offset,resizing?old.content:s.content,true)
            if(!resizing)return
            // A stationary finger need not generate scroll events during a layout transition.
            let remaining=9
            const sample=()=>{
                if(s!==this.railEvents||!this.railActive||this.dead)return
                const strip=this.$refs&&this.$refs.railSurface
                const last=this._railSample
                try{
                    const rect=strip&&dom.getComponentRect(strip)
                    const length=rect&&rect.size&&rect.size[s.axis==='y'?'height':'width']
                    if(rect&&rect.result!==false&&Number.isFinite(length)&&length>0&&!last.excess){
                        this.paintRail(s,last.offset,Math.round(length),true)
                    }
                }catch(_){return}
                if(--remaining>0)this.later('railLayout',sample,40)
            }
            this.later('railLayout',sample,32)
        },
        readRail(s,e,ended){
            if(s!==this.railEvents||this.dead)return
            const payload=e&&e.contentOffset?e:e&&e.data
            const value=payload&&payload.contentOffset&&payload.contentOffset[s.axis]
            const size=payload&&payload.contentSize&&payload.contentSize[s.axis==='y'?'height':'width']
            const last=this._railSample
            if(!Number.isFinite(value)&&!ended)return
            const measured=Number.isFinite(size)&&size>0
            // During a width/height transition use the inner view's current length, not its target.
            const length=measured?size:last&&last.axis===s.axis?last.content:s.content
            const raw=Number.isFinite(value)?value:last&&last.axis===s.axis?last.offset:0
            this.paintRail(s,raw,length,ended||!s.active)
        },
        paintRail(s,raw,content,settled){
            const view=s.view,max=view>0?Math.max(0,content-view):0
            const offset=Math.min(max,Math.max(0,raw)),fraction=max?offset/max:0
            const excess=max&&!settled?raw-offset:0
            this._railSample={axis:s.axis,raw,content,offset,fraction,excess}
            // Only the native overshoot drives deformation. Anchor opposite the contacted edge.
            const limit=this.railLimit,distance=Math.min(Math.abs(excess),limit)
            // Keep the original thumb response. The surface uses the longer native excursion.
            const travel=Math.min(42,Math.max(12,Math.round(view*0.048)))
            const pressure=Math.min(1,distance/travel),compression=pressure*(2-pressure)
            const span=s.axis==='y'?22:28
            const normal=max?Math.max(10,Math.min(19,28*view/content))*span/28:span
            const length=Math.round(normal*(1-0.31*compression))
            const ink=this.railInk
            ink.rest=Math.round(normal)
            ink.length=length
            ink.position=Math.round((span-length)*fraction*10)/10
            // The transform belongs to the viewport, never the strip inside its native clip.
            ink.pivot=excess<0?view:0
            // Smooth saturation; with full travel the contact edge still moves monotonically.
            const u=distance?Math.min(1,distance/Math.min(limit,view*0.22)):0
            ink.zoom=1+Math.round(600*u*(2-u))/10000
        },
        // The visible frame survives dismissal. Its timer never writes a business field.
        clearPopup(){
            this._selectionBackdropTouch=null
            if(this._jobs){clearTimeout(this._jobs.popupFrame);delete this._jobs.popupFrame}
            const f=this.popup
            f.epoch++;f.modal='';f.phase='idle';f.title='';f.message='';f.action='';f.busy='';f.choice=''
        },
        syncPopup(){
            const f=this.popup
            if(this.dead||!this.visible||this.startupScreen){this.clearPopup();return}
            if(f.phase==='out')return
            const next=this.popupRequest
            const kind=this.modal==='assist'?'assistWait':this.modal
            if(f.modal){
                if(next&&kind===f.modal&&f.title===(kind==='assistWait'?this.assistBusy:this.title)){
                    f.message=this.message;f.action=this.action;f.busy=this.busy;f.choice=this.rebootChoice;return
                }
                const epoch=++f.epoch
                f.phase='out'
                this.later('popupFrame',()=>{
                    if(f.epoch!==epoch)return
                    this.clearPopup()
                    if(this.popupRequest)this.syncPopup()
                },190)
                return
            }
            if(!next)return
            const epoch=++f.epoch
            f.modal=kind;f.phase='opening';f.action=this.action;f.busy=this.busy;f.choice=this.rebootChoice
            f.title=kind==='assistWait'?this.assistBusy:this.title;f.message=kind==='assistWait'?'':this.message
            this.later('popupFrame',()=>{
                if(f.epoch===epoch&&this.popupRequest===next&&this.visible&&!this.startupScreen)f.phase='in'
            },30)
        },
        startupCharStyle(i,by){
            const g=this.startupGeometry,shown=this.startupCharsShown>i
            return {fontSize:px((by?24:48)*g.s),lineHeight:px((by?34:60)*g.s),width:px((by?15:56)*g.s),height:px((by?40:60)*g.s),opacity:shown?1:0,transform:shown?'translateX(0px) translateY(0px)':'translateX('+px((by?4:9)*g.s)+') translateY('+px((by?9:22)*g.s)+')'}
        },
        clearStartupScreenTimers(){
            if(this._jobs)for(const key of Object.keys(this._jobs))if(key.indexOf('startupScreen')===0){clearTimeout(this._jobs[key]);delete this._jobs[key]}
        },
        beginStartupScreen(){
            this.clearStartupScreenTimers();this._startupScreenFinish=null
            this.startupScreen=true;this.startupPhase='warmup';this.startupLogo=false;this.startupCharsShown=0;this.startupEntryDone=false
        },
        playStartupEntry(){
            if(this.startupEntryDone)return Promise.resolve()
            return new Promise(resolve=>{
                this._startupEntryResolve=resolve
                this.later('startupScreenWarmup',()=>{
                    if(!this.visible){this.pauseStartupScreen();return}
                    this.startupPhase='enter'
                    this.later('startupScreenLogo',()=>{this.startupLogo=true},40)
                    for(let i=0;i<14;i++)this.later('startupScreenChar'+i,()=>{if(this.visible)this.startupCharsShown=i+1},70+i*60)
                    this.later('startupScreenEntered',()=>{
                        this.startupEntryDone=true
                        const done=this._startupEntryResolve;this._startupEntryResolve=null
                        if(done)done()
                        if(this._startupScreenFinish)this.exitStartupScreen()
                    },1280)
                },160)
            })
        },
        finishStartupScreen(){
            this.clearStartupScreenTimers();this.startupScreen=false;this.startupPhase='done'
            const finish=this._startupScreenFinish;this._startupScreenFinish=null
            if(finish&&!this.dead)finish()
        },
        exitStartupScreen(finish){
            if(finish)this._startupScreenFinish=finish
            if(!this.visible){this.clearStartupScreenTimers();this.startupEntryDone=true;this.startupLogo=true;this.startupCharsShown=14;return}
            if(!this.startupEntryDone)return
            this.stage='100%';this.startupPhase='exit'
            this.later('startupScreenExit',()=>this.finishStartupScreen(),360)
        },
        pauseStartupScreen(){
            this.clearStartupScreenTimers();clearTimeout(this._startupProgressTimer);this._startupProgressTimer=null
            if(this.startupScreen){this.startupEntryDone=true;this.startupLogo=true;this.startupCharsShown=14;if(this.startupPhase==='exit')this.startupPhase='enter'}
            const done=this._startupEntryResolve;this._startupEntryResolve=null;if(done)done()
        },
        resumeStartupScreen(){
            if(!this.startupScreen)return
            if(this._startupScreenFinish){this.exitStartupScreen();return}
            if(this._startupPulse&&!this._startupProgressTimer)this._startupPulse()
        },
        enhancementFeatureStyle(i){
            const d=this.enhancementDimension,v=this.isPortraitV,wide=v&&this.sw>=312
            const visible=this.enhancementVisible>i,axis=v?'Y':'X'
            return {width:px(d.width),height:px(d.height),marginRight:v?'0px':'8px',marginBottom:v?'8px':'0px',
                flexDirection:wide?'row':'column',padding:wide?(this.sw>=400?'14px 20px':'8px 10px'):v?'4px 6px':'10px 6px',
                opacity:visible?1:0,transform:'translate'+axis+'('+px(visible?0:-16-i*8)+') scale('+(visible?1:0.91)+')',
                transitionDelay:(visible?i*20:0)+'ms'}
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
        async openInternalDebug(){
            if(this.assistBusy||this.internalBusy)return
            if(this._assist)this._assist.close()
            this.show('internalDebug','开发者内部调试')
            const d=this.dir+'/internal-debug'
            if(!this._internal)this._internal=createInternalDebug({exec:sh,binary:d+'/internal-debug-device',directory:d,origin:HOST,ca:d+'/ca.pem',changed:s=>{if(this.dead)return;this.internalActive=s.active;this.internalStopping=s.stopping===true||s.starting===true;this.internalEndpoint=s.endpoint;this.internalStatus=s.status;this.internalRemaining=s.remaining}})
            await this._internal.open()
        },
        closeInternalDebug(){if(this.internalBusy)return;if(this._internal)this._internal.close();this.dismiss()},
        async startInternalDebug(){
            if(this.internalBusy||!this._internal)return
            this.internalBusy=true
            try{
                const d=this.dir+'/internal-debug',base=this.dir.replace(/\/data$/,''),slots=[typeof $workspace==='string'?$workspace:'',base+'/a',base+'/b'].filter(p=>/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/[ab]$/.test(p)).map(quote).join(' ')
                const prepared=await sh('D='+quote(d)+'; [ -d "$D" ] && [ ! -L "$D" ] && [ -f "$D/device.token" ] && [ ! -L "$D/device.token" ] || exit 1; for s in '+slots+'; do [ -f "$s/assets/internal-debug-device" ] && [ -f "$s/assets/internal-lan-relay" ] || continue; if [ -f "$D/internal-debug-device" ] && cmp -s "$s/assets/internal-debug-device" "$D/internal-debug-device" && cmp -s "$s/assets/internal-lan-relay" "$D/internal-lan-relay"; then echo READY;break;fi; if [ -f "$D/controller.state" ]; then exit 1;fi; umask 077; [ ! -L "$D/internal-debug-device" ] && [ ! -L "$D/ca.pem" ] || exit 1; [ ! -L "$D/internal-lan-relay" ] && cp "$s/assets/internal-lan-relay" "$D/internal-lan-relay.next" && chmod 700 "$D/internal-lan-relay.next" && mv -f "$D/internal-lan-relay.next" "$D/internal-lan-relay" && cp "$s/assets/internal-debug-device" "$D/internal-debug-device.next" && chmod 700 "$D/internal-debug-device.next" && mv -f "$D/internal-debug-device.next" "$D/internal-debug-device" && cp "$s/assist-ca.pem" "$D/ca.pem" && chmod 600 "$D/ca.pem" && echo READY;break;done')
                if(prepared!=='READY'){this.internalStatus='该功能仅面向开发者开放';return}
                if(!await prepareAwake(this.dir)){this.internalStatus='无法准备调试保活资源';return}
                await this._internal.start()
            }finally{this.internalBusy=false}
        },
        async stopInternalDebug(){if(this.internalBusy||!this._internal)return;this.internalBusy=true;try{await this._internal.stop()}finally{this.internalBusy=false}},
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
                    // Position advances at 30 Hz; avoid 125 timer wakeups per second
                    // repeatedly assigning the same quantized position.
                    this._motionInterval=setInterval(()=>{
                        if(!live()){this.clearMotion();return}
                        const t=Math.min(66,Math.max(0,Math.floor((Date.now()-start)*30/1000)))/66
                        this.motionY=Math.round(distance*(right?t:1-t))
                        if(t===1){clearInterval(this._motionInterval);this._motionInterval=null}
                    },Math.ceil(1000/30))
                }
                this.later('turn',()=>swing(!right),2260)
            }
            this.later('motion',()=>{if(live()){this.motionShown=true;this.later('turn',()=>swing(true),100)}},40)
        },
        aboutStyle(name){
            const v=this.isPortraitV, s=this.panelSize
            const layoutH=v?546:s.height
            if(name==='thanks')return v?{height:'268px',width:'100%',marginBottom:'14px'}:
                {height:px(layoutH-24),width:'312px',marginRight:'16px'}
            const room=v?this.aboutWidth-24:this.aboutWidth-352
            const scale=Math.min(1,room/310,(v?236:layoutH-28)/210)
            const n=x=>px(x*scale)
            if(name==='aboutIcon')return {width:n(78),height:n(78),marginRight:n(18)}
            if(name==='aboutIconImg')return {width:n(78),height:n(78),borderRadius:n(18)}
            if(name==='aboutName')return {fontSize:n(35)}
            if(name==='aboutVer')return {fontSize:px(Math.max(11,14*scale))}
            if(name==='metaValue')return {fontSize:n(18)}
            if(name==='metaItem')return {marginLeft:n(16),marginRight:n(16)}
            if(name==='aboutRepo')return {fontSize:px(Math.min(12,room/34))}
            return {marginTop:n(12)}
        },
        cardStyle(i){
            const v=this.isPortraitV,s=this.panelSize,about=i===4
            return {width:px(about?this.aboutWidth:s.width),height:px(about&&v?546:s.height),
                flexDirection:about&&!v?'row':'column',marginRight:v?'0px':'8px',marginBottom:v?'8px':'0px',
                padding:about?'12px':v?'16px':s.short?'9px 10px':'12px',opacity:this.shown>i?1:0.72,
                transform:this.shown>i?'translateY(0px)':'translateY(16px)'}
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
        selectionBackdropPoint(event){
            const point=event&&((event.touches&&event.touches[0])||(event.changedTouches&&event.changedTouches[0]))
            if(!point)return null
            const x=Number(point.clientX===undefined?point.pageX:point.clientX),y=Number(point.clientY===undefined?point.pageY:point.clientY)
            return Number.isFinite(x)&&Number.isFinite(y)?{x,y}:null
        },
        beginSelectionBackdrop(event){
            this._selectionBackdropIgnoreClickUntil=0
            this._selectionBackdropTouch={modal:this.modal,epoch:this.popup.epoch,point:this.selectionBackdropPoint(event),at:Date.now(),moved:!!(event&&((event.touches&&event.touches.length>1)||(event.changedTouches&&event.changedTouches.length>1)))}
        },
        moveSelectionBackdrop(event){
            const gesture=this._selectionBackdropTouch,point=this.selectionBackdropPoint(event)
            if(gesture&&((event&&event.changedTouches&&event.changedTouches.length>1)||(event&&event.touches&&event.touches.length>1)||!gesture.point||!point||Math.abs(point.x-gesture.point.x)>12||Math.abs(point.y-gesture.point.y)>12))gesture.moved=true
        },
        cancelSelectionBackdrop(){this._selectionBackdropTouch=null;this._selectionBackdropIgnoreClickUntil=Date.now()+450},
        clickSelectionBackdrop(){if(Date.now()<(this._selectionBackdropIgnoreClickUntil||0))return;this.closeSelectionBackdrop()},
        endSelectionBackdrop(event){
            const gesture=this._selectionBackdropTouch
            if(!gesture)return
            if(event&&event.touches&&event.touches.length){this.cancelSelectionBackdrop();return}
            if(this.selectionBackdropPoint(event))this.moveSelectionBackdrop(event)
            this.cancelSelectionBackdrop()
            if(gesture.moved||Date.now()-gesture.at>1200||gesture.modal!==this.modal||gesture.epoch!==this.popup.epoch)return
            this.closeSelectionBackdrop()
        },
        closeSelectionBackdrop(){
            this.cancelSelectionBackdrop()
            if(this.dead||!this.visible||this.startupScreen||this.pendingFps||this._resetRunning||this._popupCancelPending)return
            if(this.popup.modal!==this.modal||this.popup.phase!=='in'||!this.popupCancelAction)return
            // System text entry owns its close and confirmation flow.
            if(this._uuid||this._imeOpening||this._imeOverlay)return
            const action=this.popupCancelAction
            // Upload preparation stays busy while awaiting the existing note resolver.
            if(this.busy&&!(action==='note'&&this.busy==='upload'))return
            if(action==='announcement'){if(!this.annLoading)this.dismiss();return}
            if(action==='note'){this.finishNote(false);return}
            if(action==='modelRisk'){this.cancelModelWarning();return}
            if(action==='dismiss'){this.dismiss();return}
        },
        dismiss(){if(this.modal==='resetFailed')this._resetAuthorized=false;this.action='';this.modal='';this.entered=false;this.rebootChoice='';this._resetDue=0;if(this._jobs)clearTimeout(this._jobs.resetTimer)},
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
        available(){return !this.recoveryMode && !this.recoveryReadOnly && !this.startupScreen && !this._resetRunning && this.ready && this.visible && !this.dead && !this.busy && !this.pendingFps && !this.modal},
        async run(name,fn,allowedModal=''){
            const modalAllowed=name==='touchFactor'&&allowedModal==='touchGainSettings'&&this.modal===allowedModal&&!this._resetRunning&&this.ready&&this.visible&&!this.dead&&!this.busy&&!this.pendingFps
            const recoveryAllowed=this.recoveryMode&&name==='reset'&&!this._resetRunning&&this.visible&&!this.dead&&!this.busy&&!this.pendingFps&&!this.modal
            if(this.recoveryReadOnly&&name!=='reset'){this.openRecovery();return false}
            if(!this.available()&&!modalAllowed&&!recoveryAllowed) return
            const epoch=this.session
            this.busy=name;this.flash=name
            this.later('flash',()=>{this.flash=''},350)
            try { await fn() } catch(_){this.event('app.failure',{stage:'run',reason:'exception'});if(!this.dead&&this.visible&&this.session===epoch)this.info('操作未完成','请检查设备状态后重试。')}
            finally {this.busy='';if(name==='upload'&&typeof this.stopUploadProgress==='function')this.stopUploadProgress()}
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
                if(changed&&this.touchGainEnabled&&typeof disableTouchGain==='function'){
                    if(!disableTouchGain()){this.info('机型未更改','触控增强关闭尚未确认，请先关闭后重试。');return}
                    this.touchGainEnabled=false;this.touchGainState='已关闭'
                }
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
        showSleepInfo(){
            if(!this.available())return
            this.sleepInfoLeft=3;this._sleepInfoDue=Date.now()+3000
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
            const epoch=this.session
            if(!await save(this.dir,'sleep_seen','1')){if(this.modal==='sleepInfo')this.info('阅读记录未保存','请检查应用存储后重试。');return}
            if(this.dead||!this.visible||this.session!==epoch||this.modal!=='sleepInfo')return
            this.sleepSeen=true;this.dismiss()
        },
        async toggleSleep(){
            if(this.resetBlocked){this.info('请先完成全部还原','上次还原尚未完成，请从全部还原重试。');return}
            if(!this.available()||!this.enhancementExpanded)return
            if(!this.sleepEnabled&&!this.sleepSeen){this.showSleepInfo();return}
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
        openTouchGainSettings(){
            if(!this.available())return
            this.touchGainDraftTenths=Math.round((this.touchGainFactor||2.9)*10);this.touchGainFactorError=''
            this.show('touchGainSettings','触控灵敏度')
        },
        onTouchGainSlider(event){
            if(this.modal!=='touchGainSettings'||this.busy)return
            const detail=event&&event.detail,raw=typeof event==='number'?event:detail&&detail.value!==undefined?detail.value:event&&event.value
            const value=Math.round(Number(raw));if(Number.isFinite(value)&&value>=1&&value<=100){this.touchGainDraftTenths=value;this.touchGainFactorError=''}
        },
        stepTouchGain(delta){
            if(this.modal!=='touchGainSettings'||this.busy||this.dead||!this.visible||this._uuid||this._imeOpening||this._imeOverlay||![-1,1].includes(delta))return
            const current=Number(this.touchGainDraftTenths)
            if(!Number.isInteger(current)||current<1||current>100)return
            this.touchGainDraftTenths=Math.max(1,Math.min(100,current+delta));this.touchGainFactorError=''
        },
        setTouchGainRecommended(){if(this.modal==='touchGainSettings'&&!this.busy){this.touchGainDraftTenths=29;this.touchGainFactorError=''}},
        openTouchGainFactorIME(){
            if(this.modal!=='touchGainSettings'||this._uuid||!this.visible||this.dead)return
            this.initEditor();if(!this._gm){this.touchGainFactorError='输入法不可用';return}
            try{
                this._imePurpose='touchGain';this._imeOpening=true;this._imeOverlay=true;this._imeReturnUntil=0
                this._uuid=this._gm.startTextEdit(JSON.stringify({text:(this.touchGainDraftTenths/10).toFixed(1),placeholder:'0.1～10.0，步进0.1',autofocus:true,maxlength:5,inputType:'Number',confirmButtonDisabledOnTextEmpty:true,multiLinesEditVisible:false,enterButtonText:'确定'}))
                this._imeOpening=false;if(!this._uuid)this._imeOverlay=false
            }catch(_){this._imeOpening=false;this._imeOverlay=false;this.touchGainFactorError='输入法不可用'}
        },
        applyTouchGainSettings(){
            if(this.modal!=='touchGainSettings'||!this.ready||!this.visible||this.dead||this.busy||this.pendingFps||this.resetBlocked)return
            const value=this.touchGainDraftTenths/10
            if(typeof parseTouchGainFactor!=='function'||parseTouchGainFactor(value)===null){this.touchGainFactorError='请输入0.1～10.0倍，最多一位小数';return}
            return this.run('touchFactor',async()=>{
                const epoch=this.session,previous=this.touchGainFactor||2.9
                if(!await save(this.dir,'touch_gain_factor',value.toFixed(1))){this.touchGainFactorError='保存失败，请重试';return}
                if(this.dead||!this.visible||this.session!==epoch)return
                if(this.touchGainEnabled){
                    const result=configureTouchGain(value)
                    if(!result.ok){await save(this.dir,'touch_gain_factor',previous.toFixed(1));this.touchGainFactorError='应用未确认，保留原倍率';return}
                }
                this.touchGainFactor=value;this.touchGainFactorError='';this.dismiss()
                if(!this.touchGainEnabled)this.info('倍率已保存','如果您要使用该功能，请在系统增强中打开触控增强')
                this.event('setting.change',{setting:'touch_gain_factor',after:value,ok:true})
            },'touchGainSettings')
        },
        showTouchGainInfo(){
            if(!this.available())return
            this.touchGainInfoLeft=3;this._touchGainInfoDue=Date.now()+3000
            this.show('touchGainInfo','触控增强','启用后可以修改屏幕的触控灵敏度，例如P5设备的屏幕非常难以滑动，使用该功能可以让屏幕变得比较丝滑，可以在0.1~10倍中调整，默认推荐2.9倍（适用于P5设备），该功能的倍率设置和功能开关永久保存，开机遵循总开关启动')
            const tick=()=>{if(this.modal!=='touchGainInfo'||this.dead)return;this.touchGainInfoLeft=Math.max(0,Math.ceil((this._touchGainInfoDue-Date.now())/1000));if(this.touchGainInfoLeft)this.later('touchGainInfo',tick,100)}
            this.later('touchGainInfo',tick,100)
        },
        async closeTouchGainInfo(){
            if(this.modal!=='touchGainInfo'||this.busy||this.dead||!this.visible||Date.now()<this._touchGainInfoDue)return
            const epoch=this.session
            if(!await save(this.dir,'touch_gain_seen','1')){if(this.modal==='touchGainInfo')this.info('阅读记录未保存','请检查应用数据目录后重试。');return}
            if(this.dead||!this.visible||this.session!==epoch||this.modal!=='touchGainInfo')return
            this.touchGainSeen=true;this.dismiss()
        },
        toggleTouchGain(){
            if(!this.available()||!this.enhancementExpanded||this.resetBlocked)return
            if(!this.touchGainEnabled&&!this.touchGainSeen){this.showTouchGainInfo();return}
            return this.run('touchGain',async()=>{
                if(typeof touchGainModule!=='function'){this.info('触控增强不可用','控制模块尚未就绪。');return}
                const m=touchGainModule();if(!m){this.info('触控增强不可用','当前固件无法加载控制模块。');return}
                const next=!this.touchGainEnabled,before=(await load(this.dir,'touch_gain_mode'))==='1'
                if(next){const verified=touchGainResult(m.status());if(!verified.ok||!verified.available){this.info('暂不支持多机型适配','当前固件原生路径尚未通过核验，未改变启用选择。');return}}
                if(!await save(this.dir,'touch_gain_mode',next?'1':'0')){this.info('触控增强未保存','请检查应用存储后重试。');return}
                const configured=next?configureTouchGain(this.touchGainFactor):{ok:true}
                const r=configured.ok?touchGainResult(next?m.enable():m.disable()):configured
                if(!r.ok||r.enabled!==next)await save(this.dir,'touch_gain_mode',before?'1':'0')
                await readTouchGain(this)
                if(r.ok&&typeof syncTouchGainBoot==='function')await syncTouchGainBoot(this.dir,next&&this.persistent)
                if(!r.ok||this.touchGainEnabled!==next)this.info('暂不支持多机型适配','当前原生触控路径尚未通过验证，已保留倍率设置，未强行启用。可上传运行日志。')
                this.event('setting.change',{setting:'touch_gain',after:this.touchGainEnabled,ok:r.ok})
            })
        },
        async readPenTip(){
            const read=this._penTipRead=(this._penTipRead||0)+1,epoch=this.session
            const live=()=>!this.dead&&!this.resetBlocked&&this.session===epoch&&this._penTipRead===read
            const seen=(await load(this.dir,'pen_tip_seen'))==='1'
            if(!live())return
            this.penTipSeen=seen
            if(!this.dir||this.resetBlocked){this.penTipAvailable=false;this.penTipState='待还原';return}
            const r=await penTipRun(this.dir,'status')
            if(!live())return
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
            const epoch=this.session,version=this._sleepVersion||0
            const live=()=>!this.dead&&!this.resetBlocked&&this.session===epoch&&(this._sleepVersion||0)===version
            if(typeof this.readSleep==='function'){
                try{await this.readSleep()}catch(_){if(live()){this.sleepAvailable=false;this.sleepState='读取失败';this._sleepNeedsRead=true}}
            }
            if(!live())return
            const seen=(await load(this.dir,'sleep_seen'))==='1'
            if(live())this.sleepSeen=seen
        },
        async monitor(){
            if(this.polling||!this.visible||this.dead) return
            this.polling=true
            const epoch=this.session
            try {
                const raw=await sh(MONITOR)
                if(this.dead || !this.visible || epoch!==this.session)return
                // Leave unchanged reactive objects in place. Polling should not
                // rebuild core tiles or battery bindings when readings are stable.
                if(raw===this._monitorRaw)return
                this._monitorRaw=raw
                const {cores,b,gpu}=readings(raw)
                if(cores.length!==this.cores.length || cores.some((c,i)=>c.id!==this.cores[i].id || c.ghz!==this.cores[i].ghz))this.cores=cores
                if(Object.keys(b).some(k=>b[k]!==this.battery[k]))this.battery=b
                if(gpu!==this.gpuMHz)this.gpuMHz=gpu
            } finally {this.polling=false}
        },
        async readSettings(identity){
            if(this.recoveryMode&&!this._recoveryInitializing){this.recoveryDetails='恢复模式下未执行常规设置恢复。请先修复读取，或从恢复页重试。';return false}
            if(this._settingsReading)return this._settingsReading
            const pending=(async()=>{
            const epoch=this.session,initial=!this.ready,busy=this.busy,token=identity&&identity.startupToken
            let initialModel
            const live=()=>!this.dead&&(!token||(!this._startupCancelled&&this._startupToken===token))&&(initial||(this.session===epoch&&this.busy===busy))
            if(!live())return
            if(!this.ready){
                const board=identity?identity.board:await sh('get_pcba_version 2>/dev/null | head -1')
                if(!live())return
                const dt=identity?identity.dt:await sh('cat /proc/device-tree/model 2>/dev/null | tr -d "\\000"')
                if(!live())return
                this._p5=board==='Almond_V0';this.autoClass=detectModel(board,dt)
                const savedModel=await load(this.dir,'model_mode');if(!live())return;initialModel=savedModel
                this.applyModel(savedModel)
            }
            if(typeof recoverPendingReset==='function')await recoverPendingReset(this)
            if(!live())return
            const resetMarker=await sh('if [ -e '+this.dir+'/reset.pending ] || [ -L '+this.dir+'/reset.pending ]; then echo RESET_PENDING; else echo RESET_CLEAR; fi')
            if(!live())return
            this.resetBlocked=resetMarker!=='RESET_CLEAR';this._resetPendingVerified=resetMarker==='RESET_PENDING'
            if(this.resetBlocked){
                this.savedFps=0;this.persistent=false;this.hasHook=false;this.extreme=false
                this.silentAvailable=false;this.sleepAvailable=false;this.penTipAvailable=false;this.touchGainAvailable=false
                this.silentState=this.sleepState=this.penTipState=this.touchGainState='待核实还原'
                this.persistState='待还原';this.persistNote='自动重新应用已暂停，可从恢复页查看和重试。'
                return false
            }
            if(!this.ready){
                let mode=initialModel
                if(this.autoClass==='D'){
                    const route=await load(this.dir,'model_route_v110');if(!live())return
                    if(!MODEL_MODES.includes(route)){
                        mode='D';const saved=await save(this.dir,'model_mode',mode);if(!live())return
                        if(saved){await save(this.dir,'model_route_v110','D');if(!live())return}
                    }
                }
                this.applyModel(mode)
                if(!MODEL_MODES.includes(mode) && this.dir)this.show('model','选择机型')
            }
            const record=Number(await load(this.dir,'target_fps'))
            if(!live())return
            this.savedFps=SUPPORTED_LEVELS.includes(record)?record:0
            await this.readSilent()
            if(!live())return
            await this.readEnhancementSleep()
            if(!live())return
            await this.readPenTip()
            if(!live())return
            if(typeof readTouchGain==='function')await readTouchGain(this)
            if(!live())return
            await this.readStartup()
            if(!live())return
            if(typeof restoreTouchGainChoice==='function')await restoreTouchGainChoice(this)
            if(typeof syncTouchGainBoot==='function'&&!this.resetBlocked)await syncTouchGainBoot(this.dir,(await load(this.dir,'touch_gain_mode'))==='1')
            if(!live())return
            const native=nativeClass(modelClass(this))?probeNativeFps():null
            const actual=native && SUPPORTED_LEVELS.includes(native.fps)?native.fps:0
            if(nativeClass(modelClass(this)))this.appliedFps=actual
            if(!this.resetBlocked && !nativeSafety().blocked && !this.persistent && this.modal!=='model' && (this.extreme || (modelClass(this)==='C' && actual>=40 && actual===this.savedFps)))await smoothPolicy(this.dir,actual||this.savedFps,modelClass(this),this.extreme)
            if(!live())return
            this.fps=(!this.persistent && actual) || this.savedFps || this.fallback
            })()
            this._settingsReading=pending
            try{return await pending}finally{if(this._settingsReading===pending)this._settingsReading=null}
        },
        recordSilentEvidence(name,data){
            this.event(name,data)
            if(typeof journalFor==='function')try{journalFor(this).flush().catch(()=>{})}catch(_){}
        },
        async readSilent(){
            const read=this._silentRead=(this._silentRead||0)+1,epoch=this.session,busy=this.busy,silent=this.silent
            const live=()=>!this.dead&&this.session===epoch&&this._silentRead===read&&this.busy===busy&&this.silent===silent
            if(this.resetBlocked){this.silentAvailable=false;this.silentState='待还原';this.silent=false;return}
            const prepared=speakerControl()?await speakerPrepare(this.dir):false
            if(!live())return
            const result=prepared?await speakerRun(this.dir,'status'):{ok:false,error:'command'}
            if(!live())return
            const seen=(await load(this.dir,'silent_seen'))==='1'
            if(!live())return
            const selected=await load(this.dir,'silent_mode')
            if(!live())return
            this.silentRequested=selected==='1'?true:selected==='0'?false:null
            this.silentAvailable=!!result.ok
            this.silentRuntimeConfirmed=!!result.ok&&result.route==='blocked';this.silentCheckedAt=Date.now()
            this.silentState=result.ok?(result.route==='blocked'?'已启用':result.route==='ready'?(this.silentRequested===true?'未生效':'已关闭'):'保护待恢复'):(result.error==='unsupported'?'暂不支持':'状态未确认')
            this.silent=result.ok&&result.route==='blocked'
            this.silentSeen=seen
            const observation=JSON.stringify([result.ok,result.route||'unavailable',result.error||'none'])
            if(this._silentEvidenceObservation!==observation){
                this._silentEvidenceObservation=observation
                this.recordSilentEvidence('silent.observation',{enabled:this.silent,ok:!!result.ok,route:result.route||'unavailable',reason:result.error||'none'})
            }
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
                this._silentVersion=(this._silentVersion||0)+1;this._silentRead=(this._silentRead||0)+1
                this.recordSilentEvidence('silent.attempt',{enabled:next})
                if(!await speakerPrepare(this.dir)){this.recordSilentEvidence('silent.result',{enabled:next,ok:false,stage:'apply',route:'unavailable',reason:'prepare_failed'});this.info('无声模式不可用','无法准备控制资源。');return}
                const result=await speakerRun(this.dir,next?'disable':'restore')
                const accepted=!!result.ok&&result.route===(next?'blocked':'ready')
                this.recordSilentEvidence('silent.result',{enabled:next,ok:accepted,stage:'apply',route:result.route||'unavailable',reason:result.error||(accepted?'none':'route')})
                if(!accepted){await this.readSilent();this.adaptationUnsupported('无声模式未确认',result.error==='unsupported'?SILENT_UNSUPPORTED:'未取得预期扬声器状态，请刷新后重试。');return}
                const saved=await save(this.dir,'silent_mode',next?'1':'0')
                this.recordSilentEvidence('silent.result',{enabled:next,ok:!!saved,stage:'save',route:result.route,reason:saved?'none':'save_failed'})
                if(!saved){await this.readSilent();this.info('无声模式未保存','本次扬声器状态已改变，但开机设置未写入。请刷新后重试。');return}
                this.silent=next;this.silentRequested=next;this.silentRuntimeConfirmed=next;this.silentCheckedAt=Date.now();this.silentState=next?'已启用':'已关闭'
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
            const read=this._startupRead=(this._startupRead||0)+1,epoch=this.session,cls=modelClass(this),busy=this.busy
            const before={extreme:this.extreme,persistent:this.persistent,silent:this.silent}
            const live=()=>!this.dead&&this.session===epoch&&this._startupRead===read&&modelClass(this)===cls&&this.busy===busy&&Object.keys(before).every(k=>this[k]===before[k])
            const s=await startup(this.dir)
            if(!live())return
            const savedExtreme=(await load(this.dir,'extreme_mode'))==='1'
            if(!live())return
            const extreme=savedExtreme&&cls==='C'
            if(savedExtreme&&!extreme&&!nativeSafety().blocked){await save(this.dir,'extreme_mode','0');if(!live())return}
            let gpuMax=this.gpuMax
            if(!nativeSafety().blocked&&extreme&&!gpuMax){gpuMax=await gpuCeiling(this.dir);if(!live())return}
            if(s&&!this.resetBlocked&&!this._penTipBootReconciled&&typeof syncPenTipBoot==='function'){
                const selected=(await load(this.dir,'pen_tip_mode'))==='1'
                if(!live())return
                const ok=await syncPenTipBoot(this.dir,s.active&&selected)
                if(!live())return
                if(!ok){this.persistNote='智能笔头开机入口未同步，请刷新重试';return}
                this._penTipBootReconciled=true
            }
            if(s&&!this.resetBlocked&&typeof syncTouchGainBoot==='function'&&!this._touchBootReconciled){const selected=(await load(this.dir,'touch_gain_mode'))==='1';if(!live())return;await syncTouchGainBoot(this.dir,s.active&&selected);if(!live())return;this._touchBootReconciled=true}
            this.extreme=extreme;this.gpuMax=gpuMax
            this.persistent=!!s&&s.active&&(cls!=='D'||this.silent)
            this.hasHook=!!s&&s.match==='1/1'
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
            try{ok=await setStartup(this.dir,next,this.fps,modelClass(this));if(ok&&typeof syncTouchGainBoot==='function')ok=await syncTouchGainBoot(this.dir,next&&(await load(this.dir,'touch_gain_mode'))==='1')}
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

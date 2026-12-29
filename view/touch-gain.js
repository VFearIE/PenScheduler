const TOUCH_GAIN_DEFAULT=2.9
function parseTouchGainFactor(raw){
 const text=String(raw==null?'':raw).trim()
 if(!/^(?:\d+(?:\.\d{1})?|\.\d)$/.test(text))return null
 const value=Number(text),tenths=Math.round(value*10)
 return Number.isFinite(value)&&tenths>=1&&tenths<=100&&Math.abs(value*10-tenths)<1e-7?tenths/10:null
}
let _touchGainModule
function touchGainModule(){
 if(_touchGainModule)return _touchGainModule
 try{const m=require('touch_gain');if(m&&typeof m.status==='function'&&typeof m.disable==='function')return (_touchGainModule=m);return null}catch(_){return null}
}
function touchGainResult(raw){try{const r=JSON.parse(String(raw));return r&&typeof r.ok==='boolean'&&typeof r.enabled==='boolean'?r:{ok:false,reason:'invalid-response'}}catch(_){return {ok:false,reason:'invalid-response'}}}
async function readTouchGain(page){
 const epoch=page.session,version=page._sleepVersion||0
 const [seen,saved]=await Promise.all([load(page.dir,'touch_gain_seen'),load(page.dir,'touch_gain_factor')])
 if(page.dead||page.resetBlocked||page.session!==epoch||(page._sleepVersion||0)!==version)return
 page.touchGainSeen=seen==='1';page.touchGainFactor=parseTouchGainFactor(saved)||TOUCH_GAIN_DEFAULT
 const m=touchGainModule(),r=m?touchGainResult(m.status()):{ok:false,reason:'module-unavailable',enabled:false}
 page.touchGainAvailable=r.ok&&r.available===true;page.touchGainEnabled=r.enabled===true
 if(r.enabled&&parseTouchGainFactor(r.multiplier)!==null)page.touchGainFactor=Number(r.multiplier)
 page.touchGainState=r.ok?(r.enabled?'已启用':'已关闭'):'暂不支持多机型适配'
}
function disableTouchGain(){const m=touchGainModule();if(!m)return false;const r=touchGainResult(m.disable());return r.ok&&!r.enabled}
function configureTouchGain(factor){const m=touchGainModule();if(!m||typeof m.setMultiplier!=='function')return {ok:false,reason:'module-unavailable',enabled:false};return touchGainResult(m.setMultiplier(factor))}
async function restoreTouchGainChoice(page){
 if(!page.persistent||page.resetBlocked||page.dead||!page.visible)return
 const epoch=page.session,version=page._sleepVersion||0
 const [selected,saved]=await Promise.all([load(page.dir,'touch_gain_mode'),load(page.dir,'touch_gain_factor')])
 if(selected!=='1'||page.dead||page.resetBlocked||!page.visible||page.session!==epoch||(page._sleepVersion||0)!==version)return
 const m=touchGainModule();if(!m)return
 const factor=parseTouchGainFactor(saved)||TOUCH_GAIN_DEFAULT
 const state=touchGainResult(m.status())
 if(state.ok&&state.enabled&&Number(state.multiplier)===factor){page.touchGainEnabled=true;page.touchGainAvailable=true;return}
 const configured=configureTouchGain(factor)
 const result=configured.ok?touchGainResult(m.enable()):configured
 if(page.dead||page.resetBlocked||page.session!==epoch||(page._sleepVersion||0)!==version)return
 page.touchGainAvailable=result.ok&&result.available===true;page.touchGainEnabled=result.enabled===true
 if(result.ok&&parseTouchGainFactor(result.multiplier)!==null)page.touchGainFactor=Number(result.multiplier)
 page.touchGainState=result.ok?(result.enabled?'已启用':'已关闭'):'暂不支持多机型适配'
}

const TOUCH_BOOT=typeof __TOUCH_BOOT_TEMPLATE__==='undefined'?'':__TOUCH_BOOT_TEMPLATE__
async function syncTouchGainBoot(dir,on){
 if(!/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(String(dir||'')))return false
 let state
 if(on){state=await startup(dir);if(!state)return false;on=state.active}
 if(on){
  const script=TOUCH_BOOT.replace('__DIR__',dir)
  if(!await save(dir,'touch-boot.sh',script))return false
  if(await sh('chmod 700 '+quote(dir+'/touch-boot.sh')+' && echo READY')!=='READY')return false
  return editHook(state.hook,dir,true,false,'touchGain')
 }
 for(const hook of HOOKS){if(!await editHook(hook,dir,false,true,'touchGain'))return false}
 return await sh('cd '+quote(dir)+' && [ ! -L touch-boot.sh ] && rm -f touch-boot.sh && echo REMOVED')==='REMOVED'
}

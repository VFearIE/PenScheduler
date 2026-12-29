<template><div class="touchRestore"></div></template>
<script>
export default{
 async mounted(){
  const dir=typeof $dataDir==='string'?$dataDir.replace(/\/{2,}/g,'/').replace(/\/$/,''):''
  const shell=async c=>String((await require('bridge').Shell.execAsync(c)).output||'').trim()
  try{
   if(!/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir))return
   const validate=`cd ${dir} || exit 1
[ ! -e reset.pending ] && [ ! -L reset.pending ] && [ -x boot.sh ] && [ ! -L boot.sh ] && [ -x touch-boot.sh ] && [ ! -L touch-boot.sh ] || exit 1
[ ! -L touch.pending ] && [ ! -L touch_gain_mode ] && [ ! -L touch_gain_factor ] || exit 1
[ "$(cat touch_gain_mode)" = 1 ] || exit 1
read -r stamp ticket < touch.pending || exit 1
p=$(pidof miniapp);case "$p" in ''|*[!0-9]*) exit 1;;esac
read -r line < /proc/$p/stat || exit 1;set -- $line
[ "$p-\${22}" = "$stamp" ] || exit 1
printf '%s %s %s' "$stamp" "$ticket" "$(cat touch_gain_factor 2>/dev/null || echo 2.9)"
`
   const request=await shell(validate),parts=request.split(' ')
   if(!/^\d+-\d+$/.test(parts[0])||!/^[a-f0-9-]{36}$/.test(parts[1]))return
   const factor=Number(parts[2]);if(!Number.isFinite(factor)||factor<0.1||factor>10||Math.abs(factor*10-Math.round(factor*10))>0.000001)return
   const m=require('touch_gain'),set=JSON.parse(m.setMultiplier(factor));let ok=false,reason=String(set.reason||'configure-unconfirmed')
   if(set.ok){const on=JSON.parse(m.enable());ok=on.ok&&on.enabled&&Number(on.multiplier)===factor;reason=String(on.reason||'enable-unconfirmed')}
   reason=reason.replace(/[^a-z0-9-]/g,'').slice(0,64)||'unconfirmed'
   if(await shell(validate)!==request)return
   await shell(validate+`[ "$stamp $ticket" = "${parts[0]} ${parts[1]}" ] || exit 1
umask 077; [ ! -L touch.resume ] || exit 1; t=$(mktemp ./touch-resume.XXXXXX) || exit 1
printf '%s %s %s %s\\n' "$ticket" ${ok?'confirmed':'unconfirmed'} '${reason}' '${factor.toFixed(1)}' > "$t" && mv -f "$t" touch.resume`)
  }catch(_){}finally{try{this.$page.finish()}catch(_){}}
 }
}
</script>
<style scoped>.touchRestore {width:1px;height:1px;}</style>

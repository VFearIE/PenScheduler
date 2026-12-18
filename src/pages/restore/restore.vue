<template><div class="restore"><text class="status">正在恢复帧率…</text></div></template>
<script>
// A short-lived page is supported on stock firmware without persistent service privileges.
export default {
 data(){return {}},
 async mounted(){
    const dir=typeof $dataDir==='string'?$dataDir.replace(/\/{2,}/g,'/').replace(/\/$/,''):''
    const shell=async cmd=>String((await require('bridge').Shell.execAsync(cmd)).output||'').trim()
    try{
        if(!/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir))return
        const validate=`cd ${dir} || exit 1
[ -x boot.sh ] && [ ! -L boot.sh ] && [ -f resume.pending ] && [ ! -L resume.pending ] || exit 1
read -r stamp target ticket < resume.pending || exit 1
p=$(pidof miniapp); case "$p" in ''|*[!0-9]*) exit 1;; esac
read -r stat < /proc/$p/stat || exit 1; set -- $stat
[ "$p-\${22}" = "$stamp" ] && [ "$(cat target_fps)" = "$target" ] || exit 1
case "$(cat model_mode)" in auto|C) ;; *) exit 1;; esac
case "$(get_pcba_version)" in Almond_V0|Cherry-3566_V0|RK3566_Cherry_V0) ;; *) exit 1;; esac
`
        const req=await shell(validate+'echo "$stamp $target $ticket"')
        if(!/^\d+-\d+ (10|20|30|45|48|60) [a-f0-9-]{36}$/.test(req))return
        const target=Number(req.split(' ')[1])
        const mod=require('fpsctl'), read=()=>JSON.parse(mod.probe())
        const before=read()
        if(!before.ok||!before.hasGetter)return
        if(before.fps!==target && !JSON.parse(mod.setFps(target)).ok)return
        const after=read()
        if(!after.ok || after.fps!==target || after.intervalMs!==Math.floor(1000/target))return
        await shell(validate+`[ "$stamp $target $ticket" = "${req}" ] || exit 1
umask 077; t=$(mktemp ./resume.XXXXXX) || exit 1
printf '%s %s %s %s %s\\n' "$stamp" "$target" ${Number(after.intervalMs)} ${Number(before.fps)} "$ticket" > "$t" && mv -f "$t" resume.ok`)
    }catch(e){console.warn('[PS109] restore failed')}
    finally {try{this.$page.finish()}catch(_){try{$falcon.closePageByName('restore')}catch(_){}}}
 }
}
</script>
<style lang="less" scoped>
.restore {width:100%; height:100%; align-items:center; justify-content:center; background-color:#edf2f9;}
.status {font-size:15px;color:#254d89;}
</style>

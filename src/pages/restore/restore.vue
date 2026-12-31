<template><div class="restore" :style="restoreStyle"><image class="restoreIcon" :style="iconStyle" :src="icon"></image><div class="restoreWords"><text class="restoreTitle" :style="titleStyle">笔上调度已经介入</text><text class="restoreSubtitle" :style="subtitleStyle">正在恢复您的帧率…</text></div></div></template>
<script>
import restoreIconImg from '../../../images/restore_icon.png'
// A short-lived page is supported on stock firmware without persistent service privileges.
export default {
 data(){
    let w=936,h=280
    try{const screen=typeof $falcon!=='undefined'&&$falcon.getScreenInfo?$falcon.getScreenInfo():null;if(screen&&screen.width&&screen.height){w=screen.width;h=screen.height}}catch(_){}
    const scale=Math.min(1,w/680,h/220),size=Math.round(156*scale)
    return {icon:restoreIconImg,restoreStyle:{padding:Math.round(20*scale)+'px'},iconStyle:{width:size+'px',height:size+'px',marginRight:Math.round(30*scale)+'px'},titleStyle:{fontSize:Math.round(32*scale)+'px'},subtitleStyle:{fontSize:Math.round(28*scale)+'px'}}
 },
 async mounted(){
    const dir=typeof $dataDir==='string'?$dataDir.replace(/\/{2,}/g,'/').replace(/\/$/,''):''
    const shell=async cmd=>String((await require('bridge').Shell.execAsync(cmd)).output||'').trim()
    try{
        if(!/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(dir))return
        const validate=`cd ${dir} || exit 1
[ ! -e reset.pending ] && [ ! -L reset.pending ] && [ -x boot.sh ] && [ ! -L boot.sh ] && [ -f resume.pending ] && [ ! -L resume.pending ] || exit 1
read -r stamp target ticket < resume.pending || exit 1
p=$(pidof miniapp); case "$p" in ''|*[!0-9]*) exit 1;; esac
read -r stat < /proc/$p/stat || exit 1; set -- $stat
[ "$p-\${22}" = "$stamp" ] && [ "$(cat target_fps)" = "$target" ] || exit 1
case "$(cat model_mode)" in auto|C) ;; *) exit 1;; esac
forced=0
if [ "$(cat model_mode 2>/dev/null)" = C ] && [ "$(cat model_route_v110 2>/dev/null)" = C ]; then forced=1; fi
if [ "$forced" != 1 ]; then
case "$(get_pcba_version)" in Almond_V0) ;; *) exit 1;; esac
# Automatic restoration requires the verified P5 native layout.
awk '$6 ~ /\\/libfalcon.*\\.so/ && (NF!=6 || $6 !~ /^\\/(usr\\/)?lib\\/libfalcon\\.so$/) {bad=1} END{exit bad}' /proc/$p/maps || exit 1
lib=$(awk '$2 ~ /^r.x/ && $6 ~ /^\\/(usr\\/)?lib\\/libfalcon\\.so$/ && NF==6 {print $6}' /proc/$p/maps | sort -u)
case "$lib" in /lib/libfalcon.so|/usr/lib/libfalcon.so) ;; *) exit 1;; esac
inode=$(stat -Lc %i "$lib" 2>/dev/null) || exit 1
awk -v lib="$lib" -v inode="$inode" '$6==lib && $2 ~ /^r.x/ && $5==inode && NF==6 {ok=1} END{exit !ok}' /proc/$p/maps || exit 1
# Falcon file identity must match the running mapping. Compatibility itself
# is verified below by the native probe, including the rate getter.
awk '$6 ~ /\\/libjsapi_fpsctl.*\\.so/ && !(NF==6 || (NF==7 && $7=="(deleted)")) {bad=1} END{exit bad}' /proc/$p/maps || exit 1
mods=$(awk '$6 ~ /\\/libjsapi_fpsctl.*\\.so/ {print $6}' /proc/$p/maps | sort -u)
for f in $mods; do
    case "$f" in /userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so|/userdisk/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so|/userdata/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so|/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/[ab]/libs/libjsapi_fpsctl*.so) ;; *) exit 1;; esac
    records=$(awk -v lib="$f" '$6==lib && $3=="00000000" && (NF==6 || (NF==7 && $7=="(deleted)")) {print $1 ":" $5}' /proc/$p/maps)
    [ -n "$records" ] || exit 1
    for record in $records; do
        mapped=\${record%%:*}; expected_inode=\${record#*:}
        source=$f
        if [ -r /proc/$p/map_files/$mapped ]; then source=/proc/$p/map_files/$mapped; fi
        mi=$(stat -Lc %i "$source" 2>/dev/null) || exit 1
        [ "$mi" = "$expected_inode" ] || exit 1
        case "$f" in
            *libjsapi_fpsctl_rates117*) offset=1896; count=2808; expected=0b9ba84c3fe1ca953ad8ff0631a2d386;;
            *) offset=1824; count=2816; expected=58405d5e55a0c65bd5d59cbf36c58736;;
        esac
        mh=$(dd if="$source" bs=1 skip=$offset count=$count 2>/dev/null | md5sum) || exit 1; mh=\${mh%% *}
        [ "$mh" = "$expected" ] || exit 1
    done
done
fi
`
        const req=await shell(validate+'echo "$stamp $target $ticket"')
        if(!/^\d+-\d+ (10|20|30|40|45|48|50|60) [a-f0-9-]{36}$/.test(req))return
        const target=Number(req.split(' ')[1])
        const mod=require('fpsctl_rates117'), read=()=>JSON.parse(mod.probe())
        const before=read()
        if(!before.ok||!before.hasGetter)return
        if(await shell('test ! -e '+dir+'/reset.pending && echo ACTIVE')!=='ACTIVE')return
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
.restore {width:100%;height:100%;flex-direction:row;align-items:center;justify-content:center;background-color:#edf2f9;padding:20px;}
.restoreIcon {width:156px;height:156px;border-radius:37px;margin-right:30px;flex-shrink:0;}
.restoreWords {justify-content:center;}
.restoreTitle {font-size:32px;font-weight:bold;color:#17355a;margin-bottom:10px;}
.restoreSubtitle {font-size:28px;color:#315da8;}
</style>

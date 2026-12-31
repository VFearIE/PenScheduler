// Standalone read-only remote adaptation evidence. QuickJS 20200705, no host APIs.
// SHA-256 constants/algorithm follow the existing GPL report.js implementation.
const LIMITS = { raw_bytes: 4194304, upload_bytes: 6291456, file_bytes: 262144,
    section_bytes: 786432, budget_ms: 45000, cards: 8, controls_per_card: 256,
    dt_nodes: 768, dt_depth: 6, technical_file_bytes: 16384, dapm_files: 192 }
const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]
function hash(bytes) {
    const n=bytes.length, a=new Uint8Array(((n+9+63)>>6)<<6); a.set(bytes); a[n]=128
    const d=new DataView(a.buffer); d.setUint32(a.length-4,n*8>>>0); d.setUint32(a.length-8,Math.floor(n/536870912))
    const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19], w=new Int32Array(64)
    const r=(v,k)=>(v>>>k)|(v<<(32-k))
    for(let p=0;p<a.length;p+=64){
        for(let i=0;i<16;i++)w[i]=d.getInt32(p+i*4)
        for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2];w[i]=(w[i-16]+(r(x,7)^r(x,18)^(x>>>3))+w[i-7]+(r(y,17)^r(y,19)^(y>>>10)))|0}
        let [a,b,c,e,f,g,j,k]=h
        for(let i=0;i<64;i++){const t=(k+(r(f,6)^r(f,11)^r(f,25))+((f&g)^(~f&j))+K[i]+w[i])|0, u=((r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c)))|0;k=j;j=g;g=f;f=(e+t)|0;e=c;c=b;b=a;a=(t+u)|0}
        const v=[a,b,c,e,f,g,j,k];for(let i=0;i<8;i++)h[i]=(h[i]+v[i])|0
    }
    return h.map(x=>('00000000'+(x>>>0).toString(16)).slice(-8)).join('')
}
function byteLength(s){let n=0;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);if(c<128)n++;else if(c<2048)n+=2;else if(c>=0xd800&&c<=0xdbff&&i+1<s.length&&s.charCodeAt(i+1)>=0xdc00&&s.charCodeAt(i+1)<=0xdfff){n+=4;i++}else n+=3}return n}
function decode(s){
    s=s.replace(/[\r\n\t ]/g,'')
    if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))throw Error('invalid-base64')
    const abc='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',pad=s.endsWith('==')?2:s.endsWith('=')?1:0
    if(pad===2&&(abc.indexOf(s[s.length-3])&15)||pad===1&&(abc.indexOf(s[s.length-2])&3))throw Error('noncanonical-base64')
    const out=new Uint8Array(s.length/4*3-pad);let j=0
    for(let i=0;i<s.length;i+=4){const v=(abc.indexOf(s[i])<<18)|(abc.indexOf(s[i+1])<<12)|((abc.indexOf(s[i+2])&63)<<6)|(abc.indexOf(s[i+3])&63);if(j<out.length)out[j++]=v>>>16;if(j<out.length)out[j++]=v>>>8;if(j<out.length)out[j++]=v}
    return {base64:s,bytes:out}
}
const shellQuote=s=>"'"+s.replace(/'/g,"'\\''")+"'"
// Separate quoting levels: no literal sleep-program name in any sh -c argv.
const quote=s=>shellQuote(s).replace(/system_sleep_wakeup/g,"system_''sleep_wakeup").replace(/power-original\.sh/g,"power-''original.sh")
const validDir=d=>typeof d==='string'&&/^\/(?:userdisk|userdata)\/(?:secondary\/)?miniapp\/data\/mini_app\/pkg\/8001910000000099\/data$/.test(d)
const SYSTEM=[
'/proc/device-tree/compatible','/proc/device-tree/model',
'/usr/bin/system_sleep_wakeup','/usr/bin/system_post_wakeup','/etc/input-event-daemon.conf',
'/usr/bin/input-event-handle','/etc/init.d/S99input-event-daemon','/usr/bin/freq_adj','/usr/bin/hal-screen',
'/tmp/input-event-daemon.conf','/userdata/cfg/input-event-daemon.conf',
'/usr/bin/len_onoff.sh','/usr/bin/bt_init.sh','/usr/bin/system_power_off',
'/etc/asound.conf','/usr/share/alsa/alsa.conf']
const SYSTEM_RESOLVED=SYSTEM.filter(p=>!p.startsWith('/proc/')).flatMap(p=>[p,'/rom'+p]).concat([
'/sys/firmware/devicetree/base/compatible','/sys/firmware/devicetree/base/model','/userdata/cfg/input-event-daemon.conf'])
const AUDIO_HISTORY=['audio-diagnostics/events.0.jsonl','audio-diagnostics/events.1.jsonl','audio-diagnostics/latest.json','audio-diagnostics/fault.json','audio-diagnostics/enabled.json','audio-diagnostics/active.json','audio-diagnostics/player-fault.json']
const OWN=['touch_gain_mode','touch_gain_factor','touch_gain_seen','touch.resume','touch-boot.sh',
'events.0.json','events.1.json','hold.events','hold.events.1','boot.sh','smooth.sh','awake-boot.sh','pen-tip-boot.sh',
'target_fps','model_mode','layout_mode','extreme_mode','silent_mode','sleep_mode','sleep_seen','pen_tip_mode','pen_tip_seen',
'hold.status','smooth.state','resume.pending','resume.ok','power/service.status','power/cleanup.receipt','power/user.intent',
'power/assist.lease','power/profile.identity','power/sleep-gate.sh','power/power-original.sh','pen-tip/guard.receipt']
// Fixed names only: never glob touchboot* or traverse a receipt directory.
function fileBody(path,limit,own){return `f=${quote(path)}
echo E116_FILE
for t in base64 sha256sum stat readlink wc head; do command -v "$t" >/dev/null 2>&1 || { echo STATUS=unsupported; echo TOOL=$t; exit; }; done
[ -e "$f" ] || { echo STATUS=missing; exit; }
p=$(readlink -f "$f")
${own?'[ "$p" = "$f" ] || { echo STATUS=unsafe-path; exit; }':`case "$p" in ${SYSTEM_RESOLVED.map(quote).join('|')}) ;; *) echo STATUS=unsafe-path; exit;; esac`}
[ -f "$f" ] || { echo STATUS=not-regular; exit; }
${own?`[ "$(stat -Lc '%h' "$f")" = 1 ] || { echo STATUS=unsafe-hardlink; exit; }`:''}
[ -r "$f" ] || { echo STATUS=permission; exit; }
echo RESOLVED=$p
b=$(stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f") || { echo STATUS=stat-failed; exit; }
n=$(wc -c < "$f"); echo REQUESTED=$n; echo BEFORE=$b
h=$(sha256sum "$f"); h=\${h%% *}; echo SHA256=$h
[ \${#h} -eq 64 ] || { echo STATUS=hash-unavailable; exit; }
echo DATA
head -c ${limit} "$f" | base64
echo DATA_END
h2=$(sha256sum "$f"); h2=\${h2%% *}; echo AFTER_SHA256=$h2
echo AFTER=$(stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f")
echo STATUS=read
echo E116_FILE_END`}
// Structured metadata is selected before output. Reject a whole value carrying
// identifier labels; never rewrite original script bytes or user-entered notes.
const META=`privacy_text() {
 value=$1
 if printf '%s\\n' "$value" | grep -Eiq '(^|[^[:alnum:]])(imei[0-9]*|meid|serial([_-]?(no|number))?|sn|uniq|unique[_-]?id)([^[:alpha:]]|$)'; then
  echo PRIVACY_OMITTED=identifier-metadata
  return 1
 fi
 printf '%s\\n' "$value"
}
privacy_file() {
 [ -r "$1" ] || return
 resolved=$(readlink -f "$1")
 [ "\${resolved##*/}" = "\${1##*/}" ] || { echo PRIVACY_OMITTED=unsafe-metadata-path; return 1; }
 value=$(head -c 2048 "$1")
 privacy_text "$value"
}
privacy_uevent() {
 [ -r "$1" ] || return
 while IFS= read -r row; do
  key=\${row%%=*}
  case "$key" in DRIVER|MODALIAS|OF_NAME|OF_TYPE|OF_COMPATIBLE_N|MAJOR|MINOR|DEVNAME) privacy_text "$row";; esac
 done < "$1"
}`
// Bounded technical files only. No register/debug dumps, full DT, or user configuration.
const TECH=`${META}
technical_text() {
 local f cap p n before value rc after
 f=$1; cap=\${2:-16384}; echo TECH_PATH=$f
 [ -e "$f" ] || { echo TECH_STATUS=missing; return; }
 [ -f "$f" ] && [ -r "$f" ] || { echo TECH_STATUS=permission-or-not-regular; return; }
 p=$(readlink -f "$f")
 [ "$p" = "$f" ] || { echo PRIVACY_OMITTED=unsafe-technical-path; return; }
 n=$(wc -c < "$f"); echo TECH_REQUESTED=$n
 before=$(stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f"); echo TECH_BEFORE=$before
 value=$(head -c "$cap" "$f"); rc=$?; echo TECH_READ_RC=$rc
 privacy_text "$value"
 after=$(stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f"); echo TECH_AFTER=$after
 [ "$before" = "$after" ] || echo TECH_STATUS=changed
 [ "$n" -le "$cap" ] && [ "\${#value}" -lt "$cap" ] || echo TECH_STATUS=truncated
}
dt_property() {
 f=$1; echo E116_FILE; echo PATH=$f
 p=$(readlink -f "$f")
 [ "$p" = "$f" ] || { echo STATUS=unsafe-path; echo E116_FILE_END; return; }
 [ -r "$f" ] && [ -f "$f" ] || { echo STATUS=permission; echo E116_FILE_END; return; }
 n=$(wc -c < "$f"); echo REQUESTED=$n; echo RESOLVED=$p
 case "\${f##*/}" in compatible|name|status|model|*-names|*routing|*widgets|*format|*prefix)
  value=$(head -c 16384 "$f" | tr '\\000' '\\n')
  privacy_text "$value" >/dev/null || { echo STATUS=privacy-omitted; echo E116_FILE_END; return; };; esac
 echo BEFORE=$(stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f")
 h=$(sha256sum "$f"); echo SHA256=\${h%% *}
 echo DATA; head -c 16384 "$f" | base64; echo DATA_END
 h=$(sha256sum "$f"); echo AFTER_SHA256=\${h%% *}
 echo AFTER=$(stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f")
 echo STATUS=read; echo E116_FILE_END
}`
// Fixed depth-first walk, only technical node families and explicitly named properties.
// Never follow a symlink subtree or enter chosen, aliases, memory, network or firmware.
const TOPOLOGY=`${META}
${TECH.slice(TECH.indexOf('dt_property()'))}
root=/sys/firmware/devicetree/base
[ -d "$root" ] || { echo DT_STATUS=missing; exit; }
DT_COUNT=0; DT_SELECTED=0
walk_dt() {
 local node=$1 depth=$2 select=$3 child base property
 DT_COUNT=$((DT_COUNT+1)); [ "$DT_COUNT" -le 768 ] || { echo DT_LIMIT=1; return; }
 base=\${node##*/}
 case "$base" in chosen|aliases|__symbols__|memory*|reserved-memory|*serial*|*efuse*|*otp*|*wifi*|*wlan*|*bluetooth*|*ethernet*|firmware) return;; esac
 case "$base" in *sound*|*audio*|*codec*|*aw883*|*i2s*|*pdm*|*touch*|*hyn*|*key*|*power*|*regulator*|*rk80*|*rk81*) select=1;; esac
 if [ "$select" = 1 ]; then
  DT_SELECTED=$((DT_SELECTED+1)); echo DT_NODE=$node
  for property in compatible name status phandle reg interrupts interrupt-parent interrupt-names clocks clock-names resets reset-names power-domains '#power-domain-cells' '#clock-cells' '#gpio-cells' gpio-controller gpios reset-gpios irq-gpios enable-gpios spk-ctl-gpios pinctrl-0 pinctrl-1 pinctrl-names rockchip,pins wakeup-source linux,code debounce-interval touchscreen-size-x touchscreen-size-y touchscreen-inverted-x touchscreen-inverted-y touchscreen-swapped-x-y sound-dai '#sound-dai-cells' rockchip,cpu rockchip,codec rockchip,audio-routing rockchip,format rockchip,mclk-fs rockchip,card-name '#sound-dai-cells' simple-audio-card,name simple-audio-card,format simple-audio-card,routing simple-audio-card,widgets simple-audio-card,mclk-fs dai-tdm-slot-num dai-tdm-slot-width regulator-name regulator-min-microvolt regulator-max-microvolt regulator-always-on regulator-boot-on vin-supply vcc-supply avdd-supply dvdd-supply; do
   [ -f "$node/$property" ] && dt_property "$node/$property"
  done
 fi
 [ "$depth" -lt 6 ] || { for child in "$node"/*; do [ -d "$child" ] && { echo DT_DEPTH_LIMIT=1; break; }; done; return; }
 for child in "$node"/*; do
  [ -d "$child" ] && [ ! -L "$child" ] || continue
  [ "$DT_COUNT" -lt 768 ] || { echo DT_LIMIT=1; break; }
  walk_dt "$child" $((depth+1)) "$select"
 done
}
walk_dt "$root" 0 0
echo DT_VISITED=$DT_COUNT; echo DT_SELECTED=$DT_SELECTED`
function topologyBody(power){const match=/for property in ([^\n]+); do/.exec(TOPOLOGY),all=match[1].split(' '),common=new Set(['compatible','name','status','phandle','reg']);const fields=all.filter(p=>common.has(p)||(power?/power|regulator|supply|gpio|pinctrl|pins|wakeup|linux,code|debounce/.test(p):!/power|regulator|supply|gpio|pinctrl|pins|wakeup|linux,code|debounce/.test(p)));let body=TOPOLOGY.replace(match[0],'for property in '+fields.join(' ')+'; do');if(!power)body=body.replace('|*power*|*regulator*|*rk80*|*rk81*','').replace('chosen|aliases|','*power-management*|*pmic*|*regulator*|chosen|aliases|');else body=body.replace('|*rk80*|*rk81*','').replace('select=1;; esac','select=1;; esac').replace('walk_dt "$child" $((depth+1)) "$select"','walk_dt "$child" $((depth+1)) 0');return body}
const AUDIO_STATE=`${TECH}
n=0
for f in /proc/asound/card[0-9]*/id /proc/asound/card[0-9]*/pcm[0-9]*/info /proc/asound/card[0-9]*/pcm[0-9]*/sub[0-9]*/info /proc/asound/card[0-9]*/pcm[0-9]*/sub[0-9]*/status /proc/asound/card[0-9]*/pcm[0-9]*/sub[0-9]*/hw_params /proc/asound/card[0-9]*/pcm[0-9]*/sub[0-9]*/sw_params; do
 [ -f "$f" ] || continue; n=$((n+1)); [ "$n" -le 128 ] || { echo PCM_LIMIT=1; break; }
 technical_text "$f"
done
[ "$n" -gt 0 ] || echo PCM_STATUS=missing
n=0
for f in /sys/kernel/debug/asoc/components /sys/kernel/debug/asoc/codecs /sys/kernel/debug/asoc/dais /sys/kernel/debug/asoc/platforms /sys/kernel/debug/asoc/*/dapm/* /sys/kernel/debug/asoc/*/*/dapm/*; do
 [ -f "$f" ] || continue; n=$((n+1)); [ "$n" -le 192 ] || { echo DAPM_LIMIT=1; break; }
 privacy_text "$f" >/dev/null || continue
 technical_text "$f"
done
[ "$n" -gt 0 ] || echo DAPM_STATUS=missing`
function powerContext(dir,part='all'){const body=`${META}
D=${quote(validDir(dir)?dir:'')}
echo GATE_ASSESSMENT=evidence-only-no-helper-execution
echo GATE_REASONS=capability-config-file,capability-config-syntax,capability-idle-chain,capability-idle-boundary,capability-input-rule,capability-sleep-file,capability-handler-file,capability-recovery-file,capability-config-changed,foreign-mount,idle-daemon-missing-ambiguous-or-paused,stock-sleep-already-running,guard-ownership-lost
for who in self 1 $(pidof miniapp input-event-daemon awake-helper 2>/dev/null); do
 case "$who" in self|1|[0-9]*) ;; *) continue;; esac
 echo NAMESPACE_PROCESS=$who
 for ns in mnt pid user; do echo NS=$ns; readlink /proc/$who/ns/$ns; echo NS_RC=$?; done
 for f in /proc/$who/exe /proc/$who/root; do value=$(readlink -f "$f"); privacy_text "$value"; done
 echo MOUNTINFO_PROCESS=$who
 if [ -r /proc/$who/mountinfo ]; then
 while IFS= read -r row; do
  set -- $row; target=$5
  case "$target" in /|/usr|/etc|/rom|/userdata|/userdisk|/data|/cfg|/usr/bin/system_sleep_wakeup|/etc/input-event-daemon.conf|/usr/bin/input-event-handle) ;; *)
   case "$D" in '') continue;; *) case "$target" in "$D"|"$D"/power|"$D"/power/*) ;; *) continue;; esac;; esac;; esac
  # Drop source/optional fields: labels, partition UUIDs or mounts for other apps aren't evidence.
  mount_id=$1; parent_id=$2; dev=$3; mount_root=$4; opts=$6
  case "$mount_root" in /|/usr|/etc|/rom|/userdata|/userdisk|/data|/cfg|*/system_sleep_wakeup|*/sleep-gate.sh|*/power-original.sh) ;; *) mount_root=omitted;; esac
  privacy_text "MOUNT id=$mount_id parent=$parent_id dev=$dev root=$mount_root target=$target options=$opts"
 done < /proc/$who/mountinfo
 else echo MOUNT_STATUS=permission-or-missing; fi
done
for f in /data/cfg/sys_config.conf /userdata/cfg/sys_config.conf; do
 [ -f "$f" ] && [ -r "$f" ] || { echo CONFIG_STATUS=missing; continue; }
 p=$(readlink -f "$f"); case "$p" in /data/cfg/sys_config.conf|/userdata/cfg/sys_config.conf|/systemdata/cfg/sys_config.conf) ;; *) echo PRIVACY_OMITTED=unsafe-config-path; continue;; esac
 echo CONFIG=$f; stat -Lc '%d:%i:%s:%Y:%Z:%f' "$f"
 # Whole system config can contain network/account values. Only numeric power keys leave device.
 grep -E '^(bright_time|idle_poweroff_time|idle_poweroff_mode|sleep_time|screen_off_time)=[0-9]{1,8}$' "$f" | head -n 16
done
for f in /tmp/system_status /sys/power/mem_sleep /sys/power/pm_async /sys/power/pm_wakeup_irq /sys/power/suspend_stats/success /sys/power/suspend_stats/fail /sys/power/suspend_stats/failed_suspend /sys/power/suspend_stats/last_failed_dev /sys/power/suspend_stats/last_failed_errno /sys/kernel/wakeup_reasons/last_resume_reason; do
 [ -r "$f" ] || continue; echo POWER_STATE=$f; privacy_file "$f"
done
if [ -n "$D" ]; then
 for f in "$D/power" "$D/power/service.status" "$D/power/cleanup.receipt" "$D/power/assist.lease" "$D/power/sleep-gate.sh"; do
  echo OWNER_PATH=$f
  [ "$(readlink -f "$f")" = "$f" ] || { echo OWNER_STATUS=unsafe-path; continue; }
  stat -Lc 'OWNER mode=%a uid=%u gid=%g dev=%d ino=%i bytes=%s mtime=%Y' "$f"; echo OWNER_RC=$?
 done
fi`;const split=body.indexOf('for f in /data/cfg/sys_config.conf');return part==='mounts'?body.slice(0,split):part==='state'?META+'\nD='+quote(validDir(dir)?dir:'')+'\n'+body.slice(split):body}
// Only numeric display settings are selected from cfg.json; no arbitrary config payloads.
const IDENTITY=`${META}
echo TOOLS
for t in timeout head base64 sha256sum stat readlink amixer readelf strings pidof; do command -v "$t" >/dev/null 2>&1 && echo "$t=available" || echo "$t=unavailable"; done
uname -srvm
for f in /proc/version /etc/os-release /etc/version /etc/firmware_version; do [ -f "$f" ] && { echo PATH=$f; privacy_file "$f"; }; done
for f in /proc/device-tree/hw_version /proc/device-tree/model_number /sys/firmware/devicetree/base/board_version /sys/firmware/devicetree/base/hw_version; do
 [ -f "$f" ] || continue
 p=$(readlink -f "$f")
 case "$p" in /sys/firmware/devicetree/base/hw_version|/sys/firmware/devicetree/base/model_number|/sys/firmware/devicetree/base/board_version) ;; *) echo PRIVACY_OMITTED=unsafe-board-path; continue;; esac
 echo BOARD=$f
 value=$(privacy_file "$f") && { printf '%s' "$value" | base64; echo; } || echo PRIVACY_OMITTED=identifier-metadata
done
for k in ro.product.model ro.build.display.id ro.build.version.incremental; do command -v getprop >/dev/null 2>&1 && { echo PROPERTY=$k; value=$(timeout 1 getprop "$k"); privacy_text "$value"; }; done
for f in /etc/miniapp/resources/cfg.json /userdata/miniapp/resources/cfg.json; do
 [ -f "$f" ] || continue; echo CFG=$f
 grep -Eo '"(width|height|direction|fps_max|rotation|dpi)"[[:blank:]]*:[[:blank:]]*[0-9]+' "$f" | head -n 32
done`
const INPUT=`${META}
# U: Uniq, physical paths and sysfs paths are not technical capability fields.
if [ -r /proc/bus/input/devices ]; then
 while IFS= read -r row; do
  case "$row" in 'I: '*|'N: Name='*|'H: Handlers='*|'B: '*) privacy_text "$row";; esac
 done <<E116_INPUT_TABLE
$(head -c 65536 /proc/bus/input/devices)
E116_INPUT_TABLE
fi
n=0
for d in /sys/class/input/event*/device; do
 [ -d "$d" ] || continue; n=$((n+1)); [ "$n" -le 32 ] || { echo INPUT_LIMIT=1; break; }; echo DEVICE=$d
 for k in name modalias properties id/bustype id/vendor id/product id/version capabilities/ev capabilities/key capabilities/rel capabilities/abs capabilities/msc capabilities/sw power/control power/runtime_status; do [ -r "$d/$k" ] && { echo FIELD=$k; privacy_file "$d/$k"; }; done
 privacy_uevent "$d/uevent"
 for link in driver device/driver; do [ -L "$d/$link" ] && { echo DRIVER_LINK=$link; value=$(readlink -f "$d/$link"); privacy_text "$value"; }; done
 node=$(readlink -f "$d/of_node")
 case "$node" in /sys/firmware/devicetree/base/*)
  value=$(privacy_text "$node") || { echo PRIVACY_OMITTED=identifier-metadata; continue; }
  echo OF_NODE=$value
  for k in name compatible status touchscreen-size-x touchscreen-size-y touchscreen-min-x touchscreen-min-y touchscreen-inverted-x touchscreen-inverted-y touchscreen-swapped-x-y; do
   [ -f "$node/$k" ] && [ -r "$node/$k" ] || continue
   property=$(readlink -f "$node/$k")
   [ "$property" = "$node/$k" ] || { echo OF_PROPERTY_RC=1; continue; }
   # Keep binary DT properties byte-exact; inspect text properties before encoding.
   case "$k" in name|compatible|status) value=$(head -c 1024 "$property" | tr '\\000' '\\n'); privacy_text "$value" >/dev/null || { echo PRIVACY_OMITTED=identifier-metadata; continue; };; esac
   echo OF_PROPERTY=$k; echo OF_ENCODING=base64-raw-property; head -c 1024 "$property" | base64; echo
  done;;
 esac
done
echo ABS_RESOLUTION=unavailable-without-EVIOCGABS`
const SCREEN=`for f in /tmp/.screen_state /tmp/screen_status /sys/kernel/gsensor/wake_enable /sys/kernel/gsensor/report_active /sys/power/state /sys/power/wakeup_count /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor /sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq /sys/class/backlight/*/brightness /sys/class/backlight/*/actual_brightness /sys/class/backlight/*/max_brightness /sys/class/backlight/*/bl_power /sys/class/graphics/fb*/virtual_size /sys/class/graphics/fb*/bits_per_pixel /sys/class/drm/card*-*/modes /sys/class/drm/card*-*/status; do
 [ -r "$f" ] || continue; echo PATH=$f; head -c 2048 "$f"; echo
done`
const AUDIO=`${META}
for f in /proc/asound/cards /proc/asound/pcm /proc/asound/version; do echo PATH=$f; head -c 16384 "$f"; echo; done
command -v amixer >/dev/null 2>&1 || { echo AMIXER=unsupported; exit; }
cards=0
for d in /proc/asound/card[0-9]*; do
 [ -d "$d" ] || continue; cards=$((cards+1)); [ "$cards" -le 8 ] || { echo CARD_LIMIT=1; break; }; c=\${d##*card}; case "$c" in *[!0-9]*|'') continue;; esac
 echo CARD=$c
 timeout 1 amixer -c "$c" info; echo INFO_RC=$?
 rows=$(timeout 1 amixer -c "$c" controls); echo CONTROLS_RC=$?
 printf '%s\\n' "$rows" | head -n 257 | while IFS= read -r row; do
  k=$((\${k:-0}+1)); [ "$k" -le 256 ] || { echo CONTROL_LIMIT=1; break; }; privacy_text "CONTROL=$row"
  n=\${row#numid=}; n=\${n%%,*}; case "$n" in *[!0-9]*|'') continue;; esac
  value=$(timeout 1 amixer -c "$c" cget "numid=$n"); rc=$?; privacy_text "$value"; echo CGET_RC=$rc
 done
done`
const AMPS=`${META}
scanned=0
n=0
for d in /sys/bus/i2c/devices/* /sys/bus/platform/devices/* /sys/class/sound/card*; do
 [ -d "$d" ] || continue
 scanned=$((scanned+1)); [ "$scanned" -le 256 ] || { echo AMP_SCAN_LIMIT=1; break; }
 metadata=$(for f in "$d/name" "$d/modalias"; do [ -r "$f" ] && head -c 256 "$f"; done; readlink -f "$d/driver")
 case "$d $metadata" in *amp*|*codec*|*audio*|*sound*|*tas*|*aw8*|*es8*|*rt56*) ;; *) continue;; esac
 privacy_text "$d" >/dev/null || { echo PRIVACY_OMITTED=identifier-metadata; continue; }
 n=$((n+1)); [ "$n" -le 48 ] || { echo AMP_LIMIT=1; break; }; echo NODE=$d
 value=$(readlink -f "$d/driver"); privacy_text "$value"
 for k in name modalias drv_ver power/control power/runtime_status; do [ -r "$d/$k" ] && { echo FIELD=$k; privacy_file "$d/$k"; }; done
 privacy_uevent "$d/uevent"
 for link in driver device/driver of_node device/of_node subsystem; do
  [ -L "$d/$link" ] || continue; echo BINDING=$link; value=$(readlink -f "$d/$link"); privacy_text "$value"
 done
done`
const LIBS=`n=0
for f in /usr/lib/libfalcon*.so* /lib/libfalcon*.so* /oem/*/lib/libfalcon*.so* /usr/lib/libminiapp*.so* /usr/bin/miniapp; do
 [ -f "$f" ] || continue; n=$((n+1)); [ "$n" -le 32 ] || { echo LIB_LIMIT=1; break; }; echo LIB=$f; readlink -f "$f"
 stat -Lc '%d:%i:%s:%Y' "$f"; timeout 1 sha256sum "$f"; echo HASH_RC=$?
 if command -v readelf >/dev/null 2>&1; then timeout 1 readelf -h -n "$f" | head -c 6144; echo; else echo ELF=unsupported; fi
done`
const ELF_LAYOUT=`${META}
f=/usr/lib/libfalcon.so
[ -f "$f" ] || f=/lib/libfalcon.so
[ -r "$f" ] || { echo ELF_STATUS=missing; exit; }
for tool in od dd base64 stat; do command -v "$tool" >/dev/null 2>&1 || { echo ELF_STATUS=unsupported; exit; }; done
p=$(readlink -f "$f"); case "$p" in /lib/libfalcon.so|/usr/lib/libfalcon.so) ;; *) echo ELF_STATUS=unsafe-path; exit;; esac
s=$(stat -Lc '%s' "$f"); case "$s" in ''|*[!0-9]*) exit;; esac
[ "$s" -le 67108864 ] || { echo ELF_STATUS=oversize; exit; }
le() {
 local o v=0 m=1
 for o in $(od -An -v -tu1 -j "$1" -N "$2" "$f"); do
  [ "$m" -le 1099511627776 ] || { [ "$o" = 0 ] || return 1; }
  v=$((v+o*m)); m=$((m*256))
 done
 [ "$v" -ge 0 ] && [ "$v" -le 67108864 ] || return 1
 echo "$v"
}
range() {
 local label=$1 offset=$2 count=$3
 [ "$offset" -le "$s" ] && [ "$count" -le 32768 ] && [ "$count" -le "$((s-offset))" ] || { echo ELF_RANGE_RC=1; return; }
 echo ELF_RANGE=$label; echo OFFSET=$offset; echo BYTES=$count; echo ENCODING=base64
 dd if="$f" bs=4096 skip="$((offset/4096))" count="$(((offset%4096+count+4095)/4096))" 2>/dev/null | dd bs=1 skip="$((offset%4096))" count="$count" 2>/dev/null | base64
 echo ELF_RANGE_END
}
echo ELF_FILE=$f; echo ELF_BEFORE=$(stat -Lc '%d:%i:%s:%Y:%Z' "$f")
range header 0 64
ph=$(le 32 8) && pe=$(le 54 2) && pn=$(le 56 2) && [ "$pe" = 56 ] && [ "$pn" -le 64 ] && range program-headers "$ph" "$((pe*pn))"
sh=$(le 40 8) && se=$(le 58 2) && sn=$(le 60 2) && [ "$se" = 64 ] && [ "$sn" -le 256 ] && range section-headers "$sh" "$((se*sn))"
if command -v readelf >/dev/null 2>&1; then
 timeout 2 readelf -Ws "$f" | grep -E 'scroller_getSpline|Scroller22getSpline|getJSNavigator|JSNavigatorC1|JSNavigatorHandlerC1|getAppName' | head -n 32; echo SYMBOLS_RC=$?
else echo ELF_SYMBOLS=unsupported; fi
echo ELF_AFTER=$(stat -Lc '%d:%i:%s:%Y:%Z' "$f")`
function runtime(dir){return `${META}
D=${quote(validDir(dir)?dir:'')}
for sample in 1 2; do
 echo SAMPLE=$sample; echo SAMPLE_TIMING=proc-uptime; head -c 128 /proc/uptime; echo
 for name in miniapp input-event-daemon weston awake-helper pen-tip-guard; do
  k=0
  for p in $(pidof "$name" 2>/dev/null); do
   k=$((k+1)); [ "$k" -le 4 ] || break; case "$p" in *[!0-9]*|'') continue;; esac
   echo PROCESS=$name:$p; head -c 2048 /proc/$p/stat; echo
   grep -E '^(Name|State|Pid|PPid|Threads|VmRSS|voluntary_ctxt_switches|nonvoluntary_ctxt_switches):' /proc/$p/status
   if [ "$sample" = 1 ]; then
    grep -E '/(usr/)?lib/.*(falcon|miniapp|asound|drm|EGL|GLES)|/libs/libjsapi_' /proc/$p/maps | head -n 48
    j=0; for f in /proc/$p/fd/*; do j=$((j+1)); [ "$j" -le 128 ] || { echo FD_LIMIT=1; break; }; t=$(readlink "$f"); case "$t" in /dev/input/*|/dev/snd/*|/dev/dri/*|/dev/fb*|/tmp/.screen_state) echo FD=$t;; esac; done
   fi
  done
 done
 if [ "$sample" = 1 ]; then timeout 1 sleep 0.2; echo SAMPLE_GAP_RC=$?; fi
done`}
function wrap(name,body,seconds){return `# E116:${name}\nif command -v timeout >/dev/null 2>&1 && command -v head >/dev/null 2>&1; then\n( echo E116_BEGIN:${name}; timeout ${seconds} sh -c ${quote('export LC_ALL=C\n'+body+'\n:')} 2>/dev/null; r=$?; echo; echo E116_RC=$r; echo E116_END:${name} ) | head -c ${LIMITS.section_bytes}\nelse echo E116_UNSUPPORTED_TIMEOUT; fi`}
function parseFrame(raw,name){
    if(typeof raw!=='string')return {status:'unavailable',text:'',complete:false}
    raw=raw.replace(/\r\n/g,'\n').trim()
    if(byteLength(raw)>LIMITS.section_bytes)return {status:'truncated',text:'',complete:false}
    if(raw==='E116_UNSUPPORTED_TIMEOUT')return {status:'unsupported',text:'',complete:false}
    const start='E116_BEGIN:'+name+'\n',end='\nE116_END:'+name
    if(!raw.startsWith(start))return {status:'unavailable',text:'',complete:false}
    const m=/\nE116_RC=(\d+)\nE116_END:[a-z0-9_-]+$/.exec(raw)
    if(!m||!raw.endsWith(end))return {status:'truncated',text:raw.slice(start.length),complete:false}
    const rc=Number(m[1]);return {status:rc===0?'complete':rc===124||rc===137?'timeout':'unavailable',exit_code:rc,text:raw.slice(start.length,m.index),complete:rc===0}
}
function parseFile(frame,path,limit){
    const r={path,status:frame.status,complete:false,requested_bytes:null,captured_bytes:0,limit_bytes:limit},s=frame.text.trim()
    if(!frame.complete)return r
    const field=k=>{const m=new RegExp('^'+k+'=(.*)$','m').exec(s);return m?m[1].trim():null}
    const status=field('STATUS');if(status!=='read'){r.status=status||'unavailable';r.tool=field('TOOL');return r}
    r.resolved=field('RESOLVED');r.before=field('BEFORE');r.after=field('AFTER');r.sha256=field('SHA256');r.after_sha256=field('AFTER_SHA256')
    const n=field('REQUESTED');r.requested_bytes=n&&/^\d+$/.test(n)?Number(n):null
    const begin=s.indexOf('\nDATA\n'),finish=s.indexOf('\nDATA_END\n')
    if(begin<0||finish<begin||!s.endsWith('E116_FILE_END')){r.status='truncated';return r}
    try{
        const d=decode(s.slice(begin+6,finish));r.raw_base64=d.base64;r.captured_bytes=d.bytes.length;r.captured_sha256=hash(d.bytes)
        if(d.bytes.length>limit){delete r.raw_base64;r.status='invalid-length'}
        else if(!r.before||!r.after)r.status='stat-unavailable'
        else if(r.before!==r.after||r.sha256!==r.after_sha256)r.status='changed'
        else if(r.requested_bytes===null)r.status='invalid-length'
        else if(r.requested_bytes>limit)r.status='truncated'
        else if(r.requested_bytes!==r.captured_bytes)r.status='length-mismatch'
        else if(!/^[a-f0-9]{64}$/.test(r.sha256||'')||r.sha256!==r.captured_sha256)r.status='hash-mismatch'
        else {r.status='complete';r.complete=true}
    }catch(_){r.status='invalid-base64'}
    return r
}
/** Decode settings only after length/stat/both source hashes and captured SHA agree. */
function verifiedSetting(files,path){
    const f=files.find(x=>x.path===path)
    if(!f||f.complete!==true||f.status!=='complete'||typeof f.raw_base64!=='string')return {value:null,reason:f?f.status:'not-collected'}
    if(f.captured_bytes>128)return {value:null,reason:'setting-too-long'}
    try{
        const d=decode(f.raw_base64),bytes=d.bytes
        if(bytes.length!==f.captured_bytes||bytes.length!==f.requested_bytes||!f.before||f.before!==f.after||f.sha256!==f.after_sha256||hash(bytes)!==f.sha256)return {value:null,reason:'unverified'}
        let value='';for(const c of bytes){if(c!==9&&c!==10&&c!==13&&(c<32||c>126))return {value:null,reason:'non-ascii-setting'};value+=String.fromCharCode(c)}
        return {value:value.trim(),reason:null}
    }catch(_){return {value:null,reason:'unverified'}}
}
function touchFactor(value){
    if(typeof value!=='number'&&typeof value!=='string')return null
    const s=String(value)
    if(!/^(?:\d+(?:\.\d)?|\.\d)$/.test(s))return null
    const n=Number(s),t=Math.round(n*10)
    return Number.isFinite(n)&&t>=1&&t<=100&&Math.abs(n*10-t)<1e-7?t/10:null
}
function touchEvidence(files,dir,options){
    const state=options&&options.touchState&&typeof options.touchState==='object'&&!Array.isArray(options.touchState)?options.touchState:null
    const out={selected_factor:null,actual_factor:null,selected_enabled:null,seen:null,enabled:null,available:null,native_ok:null,support_reason:null,scope:null,calls:null,
        source:{selected_factor:null,actual_factor:null,selected_enabled:null,seen:null,native_state:state?'options.touchState':null},
        boot_restore:{resume:null,script_present:null,confirmed:null,reason:'receipt-contract-unavailable'},factor_mismatch:null,enabled_mismatch:null,missing:[],
        policy:{default_factor:2.9,min_factor:0.1,max_factor:10,step:0.1,meaning:'user-preference-not-satisfaction'}}
    const missing=(field,reason)=>out.missing.push({field,reason})
    for(const [file,key] of [['touch_gain_factor','selected_factor'],['touch_gain_mode','selected_enabled'],['touch_gain_seen','seen']]){
        const r=verifiedSetting(files,dir+'/'+file)
        if(r.reason){missing(key,r.reason);continue}
        const value=key==='selected_factor'?touchFactor(r.value):r.value==='1'?true:r.value==='0'?false:null
        if(value===null){missing(key,'invalid-setting');continue}
        out[key]=value;out.source[key]='verified-file:'+file
    }
    if(state){
        for(const key of ['enabled','available']){if(typeof state[key]==='boolean')out[key]=state[key];else missing(key,'missing-or-invalid-native-field')}
        if(typeof state.ok==='boolean')out.native_ok=state.ok;else missing('native_ok','missing-or-invalid-native-field')
        out.actual_factor=touchFactor(state.multiplier)
        if(out.actual_factor===null)missing('actual_factor','missing-or-invalid-native-field');else out.source.actual_factor='options.touchState.multiplier'
        for(const [key,field] of [['support_reason','reason'],['scope','scope']]){
            if(typeof state[field]==='string'&&state[field].length<=160&&/^[A-Za-z0-9_.: /-]*$/.test(state[field]))out[key]=state[field]
            else missing(key,'missing-or-invalid-native-field')
        }
        if(Number.isSafeInteger(state.calls)&&state.calls>=0)out.calls=state.calls
    }else for(const key of ['enabled','available','actual_factor','native_ok','support_reason','scope'])missing(key,'native-state-not-provided')
    const resume=verifiedSetting(files,dir+'/touch.resume')
    if(resume.reason)missing('boot_restore.resume',resume.reason)
    else if(/^[A-Za-z0-9_.:-]{1,64}$/.test(resume.value))out.boot_restore.resume=resume.value
    else missing('boot_restore.resume','invalid-setting')
    const script=files.find(x=>x.path===dir+'/touch-boot.sh')
    if(script&&script.complete===true)out.boot_restore.script_present=true
    else if(script&&script.status==='missing')out.boot_restore.script_present=false
    else missing('boot_restore.script_present',script?script.status:'not-collected')
    // A script or resume token is evidence of intent, never proof of restoration.
    if(out.selected_factor!==null&&out.actual_factor!==null)out.factor_mismatch=out.selected_factor!==out.actual_factor
    if(out.selected_enabled!==null&&out.enabled!==null)out.enabled_mismatch=out.selected_enabled!==out.enabled
    out.complete=out.missing.length===0
    return out
}
function silentHistoryEvidence(files,dir){
 const out={automatic_capture:true,acoustic_verification:false,records:0,events:{},boots:[],last_observation:null,last_fault:null,last_enabled:null,last_active_playback:null,last_player_error:null,sources:[],missing:[]}
 const clean=r=>{
  if(!r||r.schema!==1||typeof r.event!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(r.event))return null
  const value={event:r.event}
  for(const k of ['mono_ms','wall_ms','sequence','pid','pid_start','baseline','backend'])if(Number.isSafeInteger(r[k])&&r[k]>=-1)value[k]=r[k]
  for(const k of ['detail','reason'])if(typeof r[k]==='string'&&/^[a-zA-Z0-9_. -]{0,80}$/.test(r[k]))value[k]=r[k]
  if(typeof r.boot_id==='string'&&/^[a-f0-9-]{36}$/.test(r.boot_id))value.boot_id=r.boot_id
  if(r.event==='player-error'){
   value.errors=Array.isArray(r.errors)?r.errors.slice(0,8).map(e=>{
    const v={};if(!e||typeof e!=='object')return v
    for(const k of ['source','category','message_tag','code_field'])if(typeof e[k]==='string'&&/^[a-zA-Z0-9_.-]{1,64}$/.test(e[k]))v[k]=e[k]
    for(const k of ['raw_backend_code','errno'])if(Number.isSafeInteger(e[k])&&e[k]>=-2147483648&&e[k]<=2147483647)v[k]=e[k]
    if(typeof e.preexisting==='boolean')v.preexisting=e.preexisting
    return v
   }):[]
   value.cause_proven=false
  }
  return value
 }
 for(const name of AUDIO_HISTORY){
  const f=files.find(x=>x.path===dir+'/'+name)
  if(!f||!f.complete||!f.raw_base64){out.missing.push({path:name,reason:f?f.status:'not-collected'});continue}
  try{
   const bytes=decode(f.raw_base64).bytes
   // Recorder uses ASCII JSON escapes. Never pass arbitrary file values to summary.
   let text='';for(const c of bytes){if(c>127)throw Error('encoding');text+=String.fromCharCode(c)}
   const rows=text.trim()?text.trim().split('\n'):[]
   if(rows.length>1024)throw Error('row-limit')
   let valid=0
   for(const line of rows){const row=clean(JSON.parse(line));if(!row)throw Error('schema');valid++
    if(name.endsWith('.jsonl')){out.records++;out.events[row.event]=(out.events[row.event]||0)+1;if(row.boot_id&&!out.boots.includes(row.boot_id)&&out.boots.length<8)out.boots.push(row.boot_id)}
    if(name.endsWith('/latest.json'))out.last_observation=row
    if(name.endsWith('/fault.json'))out.last_fault=row
    if(name.endsWith('/enabled.json'))out.last_enabled=row
    if(name.endsWith('/active.json'))out.last_active_playback=row
    if(name.endsWith('/player-fault.json'))out.last_player_error=row
   }
   out.sources.push({path:name,records:valid,sha256:f.captured_sha256})
  }catch(_){out.missing.push({path:name,reason:'invalid-history'})}
 }
 out.complete=out.missing.length===0
 out.limitations=['bounded-retention','no-recording-is-not-proof-of-no-fault','no-acoustic-samples']
 return out
}
/** read: async (shellCommand)=>text. Shell timeout is required; no helper is executed.
 * Optional sixth argument: {touchState: native status() JSON parsed in the caller}.
 * Fields are snapshotted before awaits; neither the native module nor options callbacks execute here.
 */
export async function collectEvidenceInfo(read,dir,active=()=>true,deadline=Date.now()+45000,onProgress,options){
    const started=Date.now();deadline=Math.min(deadline,started+LIMITS.budget_ms)
    const touchOptions={touchState:options&&options.touchState&&typeof options.touchState==='object'&&!Array.isArray(options.touchState)?Object.assign({},options.touchState):null}
    const out={schema_version:1,collector:'evidence116',read_only:true,complete:false,limits:Object.assign({},LIMITS),files:[],sections:{},missing:[],raw_bytes:0,duration_ms:0}
    const stop=()=>!active()?'cancelled':Date.now()>=deadline?'deadline':null
    const tasks=[]
    // Original power sources and ownership first; topology follows with its own
    // timeout so a slow mixer cannot consume the entire adaptation window.
    if(validDir(dir))for(const n of AUDIO_HISTORY)tasks.push({name:'file'+tasks.length,path:dir+'/'+n,own:true,seconds:2})
    for(const path of SYSTEM)tasks.push({name:'file'+tasks.length,path,seconds:2})
    if(validDir(dir))for(const n of OWN)tasks.push({name:'file'+tasks.length,path:dir+'/'+n,own:true,seconds:2})
    else out.missing.push({section:'app',reason:'invalid-or-missing-dir'})
    tasks.push({name:'identity',body:IDENTITY,seconds:2},
        {name:'power-context',body:powerContext(dir,'mounts'),seconds:3},
        {name:'power-state',body:powerContext(dir,'state'),seconds:3},
        {name:'runtime',body:runtime(dir),seconds:3},
        {name:'audio-state',body:AUDIO_STATE,seconds:4},
        {name:'amplifiers',body:AMPS,seconds:3},
        {name:'input',body:INPUT,seconds:4},
        {name:'topology',body:topologyBody(false),seconds:7},
        {name:'power-topology',body:topologyBody(true),seconds:7},
        {name:'libraries',body:LIBS,seconds:3},
        {name:'touch-layout',body:ELF_LAYOUT,seconds:3},
        {name:'screen',body:SCREEN,seconds:2},
        {name:'audio',body:AUDIO,seconds:8})
    out.requested_sections=tasks.length
    for(let index=0;index<tasks.length;index++){
        const t=tasks[index],reason=stop(),remaining=deadline-Date.now()
        if(reason||remaining<1100){out.missing.push({section:t.name,reason:reason||'deadline',remaining_tasks:tasks.length-index});break}
        if(out.raw_bytes>=LIMITS.raw_bytes){out.missing.push({section:t.name,reason:'raw-byte-budget',remaining_tasks:tasks.length-index});break}
        const begin=Date.now(),limit=Math.min(LIMITS.file_bytes,LIMITS.raw_bytes-out.raw_bytes),seconds=Math.max(1,Math.min(t.seconds,Math.floor(remaining/1000)-1||1))
        let f
        try{const raw=await read(wrap(t.name,t.path?fileBody(t.path,limit,t.own):t.body,seconds));const after=stop();if(after){out.missing.push({section:t.name,reason:after});break}f=parseFrame(raw,t.name)}
        catch(_){if(stop()){out.missing.push({section:t.name,reason:stop()});break}f={status:'unavailable',complete:false,text:''}}
        if(t.path){const r=parseFile(f,t.path,limit);r.duration_ms=Math.max(0,Date.now()-begin);out.files.push(r);out.raw_bytes+=r.raw_base64?r.captured_bytes:0;if(!r.complete)out.missing.push({section:t.name,path:t.path,reason:r.status})}
        else {
            let text=f.text,b=byteLength(text),budget=LIMITS.raw_bytes-out.raw_bytes
            if(b>budget){while(b>budget){text=text.slice(0,Math.max(0,text.length-Math.max(1,Math.ceil((b-budget)/3))));b=byteLength(text)}f.status='truncated';f.complete=false}
            const partial=/(?:^|\n)(?:PRIVACY_OMITTED=[^\n]+|\w+_LIMIT=1|\w+_RC=[1-9][0-9]*|\w+=unsupported)(?:\n|$)/.test(text)
            if(partial&&f.complete){f.complete=false;f.status='partial'}
            out.sections[t.name]={status:f.status,complete:f.complete,exit_code:f.exit_code,text,captured_bytes:b,duration_ms:Math.max(0,Date.now()-begin)};out.raw_bytes+=b
            if(!f.complete)out.missing.push({section:t.name,reason:f.status})
        }
        if(typeof onProgress==='function')try{onProgress({section:t.name,completed:index+1,total:tasks.length,raw_bytes:out.raw_bytes,duration_ms:Date.now()-started})}catch(_){}
    }
    out.duration_ms=Math.max(0,Date.now()-started);out.complete=out.missing.length===0
    out.touch_gain=touchEvidence(out.files,dir,touchOptions)
    out.silent_history=silentHistoryEvidence(out.files,dir)
    return fitEvidenceUpload(out)
}
/** Accepts evidence alone or a legacy info envelope containing `evidence`.
 * Existing summary keys are preserved; only evidence payload bodies may be omitted.
 * Throws RangeError if mandatory legacy fields alone cannot fit the requested byte cap.
 */
function evidenceSummary(e){
    const items=(e.files||[]).concat(Object.keys(e.sections||{}).map(k=>e.sections[k]))
    e.summary={complete:e.complete===true,bytes:0,raw_bytes:e.raw_bytes||0,sections_total:e.requested_sections||items.length,
        sections_ok:items.filter(x=>x.complete===true).length,timeouts:items.filter(x=>x.status==='timeout'||typeof x.text==='string'&&/(?:^|\n)\w+_RC=(?:124|137)(?:\n|$)/.test(x.text)).length,
        truncated:items.filter(x=>['truncated','invalid-length','length-mismatch','omitted-upload-budget'].includes(x.status)).length,duration_ms:e.duration_ms||0}
    if(e.touch_gain&&typeof e.touch_gain==='object')e.summary.touch_gain=JSON.parse(JSON.stringify(e.touch_gain))
    if(e.silent_history&&typeof e.silent_history==='object')e.summary.silent_history=JSON.parse(JSON.stringify(e.silent_history))
    return e.summary
}
export function fitEvidenceUpload(info,maxBytes=LIMITS.upload_bytes){
    if(!Number.isFinite(maxBytes)||maxBytes<2)throw RangeError('invalid evidence upload byte budget')
    const out=JSON.parse(JSON.stringify(info)),e=out&&out.collector==='evidence116'?out:out&&out.evidence
    const size=()=>byteLength(JSON.stringify(out))
    if(!e||typeof e!=='object'){if(size()>maxBytes)throw RangeError('legacy summary exceeds upload byte budget');return out}
    e.upload={budget_bytes:Math.floor(maxBytes),bytes:0,omitted:[]};evidenceSummary(e)
    const candidates=[]
    for(const k of Object.keys(e.sections||{}))if(typeof e.sections[k].text==='string')candidates.push({item:e.sections[k],key:'text',name:k,bytes:byteLength(e.sections[k].text),priority:0})
    for(const f of e.files||[])if(typeof f.raw_base64==='string')candidates.push({item:f,key:'raw_base64',name:f.path,bytes:f.raw_base64.length,priority:/\/audio-diagnostics\//.test(f.path)?3:/^\/proc\/device-tree\//.test(f.path)?2:1})
    // Retain all exact scripts before diagnostic text; retain canonical DT until last.
    candidates.sort((a,b)=>(a.priority-b.priority)||(b.bytes-a.bytes))
    for(const c of candidates){if(size()<=maxBytes)break;delete c.item[c.key];c.item.complete=false;c.item.status='omitted-upload-budget';c.item.omitted_bytes=c.bytes;e.complete=false;e.upload.omitted.push(c.name)}
    evidenceSummary(e)
    for(let i=0;i<6;i++){const n=size();if(e.upload.bytes===n&&e.summary.bytes===n)break;e.upload.bytes=n;e.summary.bytes=n}
    if(size()>maxBytes)throw RangeError('evidence metadata and legacy summary exceed upload byte budget')
    return out
}

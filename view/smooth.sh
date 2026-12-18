#!/bin/sh
# GPU policy v109. Run only with an advertised, writable GPU devfreq node.
D='__DIR__'
cd "$D" || exit 1
umask 077
G=
for dev in /sys/class/devfreq/*gpu*; do
    [ -w "$dev/min_freq" ] && [ -r "$dev/available_frequencies" ] && [ -r "$dev/max_freq" ] || continue
    [ -z "$G" ] || exit 1
    G=$dev
done
[ -n "$G" ] && [ -r /tmp/.screen_state ] || exit 1
T=
for zone in /sys/class/thermal/thermal_zone*; do
    case "$(cat "$zone/type" 2>/dev/null)" in soc-thermal|soc_thermal|cpu-thermal|gpu-thermal) T=$zone/temp; break;; esac
done
[ -r "$T" ] || exit 1
read -r cap < "$G/max_freq" || exit 1
case "$cap" in ''|*[!0-9]*) exit 1;; esac
peak=0
for n in $(cat "$G/available_frequencies"); do
    case "$n" in ''|*[!0-9]*) continue;; esac
    if [ "$n" -le "$cap" ] && [ "$n" -gt "$peak" ]; then peak=$n; fi
done
[ "$peak" -ge 1000000 ] || exit 1
if [ "$1" = probe ]; then echo "$peak"; exit 0; fi
[ ! -L smooth.lock ] && [ ! -L smooth.state ] || exit 1
exec 7>smooth.lock || exit 1
flock -n 7 || exit 0
read -r original < "$G/min_freq" || exit 1
case "$original" in ''|*[!0-9]*) exit 1;; esac
owned=0; cool=0; normal=0
if [ "$(get_pcba_version)" = Almond_V0 ] && [ "$(md5sum /usr/lib/libfalcon.so | cut -d ' ' -f 1)" = 1605307879cae1d5038e9289e3231302 ]; then normal=1; fi
release_gpu(){
    if [ "$owned" != 0 ]; then
        read -r cur < "$G/min_freq" || return 1
        if [ "$cur" = "$owned" ]; then echo "$original" > "$G/min_freq" || return 1; fi
        owned=0
    fi
}
trap release_gpu EXIT
trap 'exit 0' INT TERM HUP
prev=''
while [ -f "$D/smooth.sh" ] && [ -f "$D/gpu_session" ]; do
    [ -f gpu_session ] && read -r token policy < gpu_session || break
    case "$token" in ''|*[!0-9-]*) break;; esac
    pid=${token%-*}; case "$pid" in ''|*[!0-9]*) break;; esac
    read -r line < "/proc/$pid/stat" || break
    case "$line" in "$pid (miniapp) "*) ;; *) break;; esac
    set -- $line; [ "$pid-${22}" = "$token" ] || break
    level=$(cat target_fps 2>/dev/null)
    case "$(cat model_mode 2>/dev/null)" in auto|C) ;; *) normal=0;; esac
    extreme=$(cat extreme_mode 2>/dev/null)
    floor=0
    if [ "$extreme" = 1 ]; then floor=$peak
    elif [ "$normal" = 1 ] && [ "$policy" = C ]; then
        case "$level" in 60) floor=600000000;; 45|48) floor=400000000;; esac
    fi
    state=$(cat /tmp/.screen_state 2>/dev/null)
    read -r temp < "$T" || break
    case "$temp" in ''|*[!0-9]*) break;; esac
    [ "$temp" -gt 0 ] || break
    [ "$temp" -ge 60000 ] && cool=1
    [ "$temp" -lt 52000 ] && cool=0
    read -r ceiling < "$G/max_freq" || break
    read -r cur < "$G/min_freq" || break
    if [ "$owned" = 0 ]; then [ "$cur" = "$original" ] || break; else [ "$cur" = "$owned" ] || break; fi
    if [ "$cool" = 1 ] || [ "$state" != screen_on=1 ] || [ "$ceiling" -lt "$floor" ] || [ "$floor" -le "$original" ]; then
        release_gpu || break
    elif [ "$cur" != "$floor" ]; then
        owned=$floor
        echo "$floor" > "$G/min_freq" || break
    fi
    read -r actual < "$G/min_freq" || break
    record="$token $policy $level ${extreme:-0} $actual $cool"
    if [ "$record" != "$prev" ]; then
        t=$(mktemp ./gpu.XXXXXX) || break
        echo "$record" > "$t" && mv -f "$t" smooth.state || break
        prev=$record
    fi
    [ "$floor" != 0 ] || break
    sleep 1
done

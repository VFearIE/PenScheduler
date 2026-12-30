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
read -r current < "$G/min_freq" || exit 1
number(){
    case "$1" in ''|*[!0-9]*|0[0-9]*) return 1;; esac
    [ "${#1}" -le 15 ]
}
boot_id(){
    case "$1" in ????????-????-????-????-????????????) ;; *) return 1;; esac
    flat=$(printf '%s' "$1" | tr -d '-')
    [ "${#flat}" = 32 ] || return 1
    case "$flat" in *[!0-9a-fA-F]*) return 1;; esac
}
number "$current" || exit 1
[ ! -L gpu.baseline ] || exit 1
boot=$(cat /proc/sys/kernel/random/boot_id) || exit 1
boot_id "$boot" || exit 1
original=$current; owned=0; cool=0; normal=0
if [ -e gpu.baseline ]; then
    [ -f gpu.baseline ] && exec 6<gpu.baseline || exit 1
    read -r prior_boot prior_node prior_original prior_owned extra <&6 || exit 1
    [ -z "$extra" ] && boot_id "$prior_boot" &&
        [ "$prior_node" = "$G" ] && number "$prior_original" && number "$prior_owned" || exit 1
    tail=
    if IFS= read -r tail <&6 || [ -n "$tail" ]; then exit 1; fi
    exec 6<&-
    [ "$prior_owned" = 0 ] || [ "$prior_owned" -gt "$prior_original" ] || exit 1
    if [ "$prior_boot" = "$boot" ]; then
        # A crash may occur on either side of the write-ahead receipt. Both
        # our last owned value and the original value have known provenance.
        original=$prior_original
        if [ "$current" = "$prior_owned" ] && [ "$prior_owned" != 0 ]; then
            owned=$prior_owned
        elif [ "$current" != "$original" ]; then
            # Another writer won; retain its value and the unresolved receipt.
            exit 1
        fi
    fi
fi
record_gpu(){
    [ ! -L gpu.baseline ] || return 1
    t=$(mktemp ./gpu-owner.XXXXXX) || return 1
    # Commit both data and directory metadata before touching min_freq.
    # Unsupported sync flags fail closed rather than silently losing ordering.
    if printf '%s %s %s %s\n' "$boot" "$G" "$original" "$owned" > "$t" &&
       sync -f "$t" && mv -f "$t" gpu.baseline && sync -f .; then return 0; fi
    rm -f "$t"
    return 1
}
release_gpu(){
    if [ "$owned" != 0 ]; then
        read -r cur < "$G/min_freq" || return 1
        if [ "$cur" = "$owned" ]; then
            echo "$original" > "$G/min_freq" || return 1
            read -r restored < "$G/min_freq" || return 1
            [ "$restored" = "$original" ] || return 1
        elif [ "$cur" != "$original" ]; then
            # Preserve a third-party floor and the unresolved ownership receipt.
            return 1
        fi
        owned=0
        record_gpu || return 1
    fi
}
initialized=0; stopping=0
trap 'result=$?; trap - EXIT; if [ "$initialized" = 1 ] || [ "$stopping" = 1 ]; then release_gpu || result=1; fi; exit "$result"' EXIT
trap 'stopping=1; exit 0' INT TERM HUP
# Once a valid same-boot receipt has been adopted, termination must release
# it even while the initial durable rewrite is still running.
record_gpu || exit 1
initialized=1
if [ "$(get_pcba_version)" = Almond_V0 ]; then normal=1; fi
prev=''
while [ ! -e "$D/reset.pending" ] && [ -f "$D/smooth.sh" ] && [ -f "$D/gpu_session" ]; do
    [ -f gpu_session ] && read -r token policy < gpu_session || break
    case "$token" in ''|*[!0-9-]*) break;; esac
    pid=${token%-*}; case "$pid" in ''|*[!0-9]*) break;; esac
    read -r line < "/proc/$pid/stat" || break
    case "$line" in "$pid (miniapp) "*) ;; *) break;; esac
    set -- $line; [ "$pid-${22}" = "$token" ] || break
    level=; mode=; extreme=
    IFS= read -r level < target_fps 2>/dev/null || :
    IFS= read -r mode < model_mode 2>/dev/null || :
    case "$mode" in auto|C) ;; *) normal=0;; esac
    IFS= read -r extreme < extreme_mode 2>/dev/null || :
    floor=0
    if [ "$extreme" = 1 ]; then floor=$peak
    elif [ "$normal" = 1 ] && [ "$policy" = C ]; then
        case "$level" in 60) floor=600000000;; 40|45|48|50) floor=400000000;; esac
    fi
    state=
    IFS= read -r state 2>/dev/null < /tmp/.screen_state || :
    read -r temp < "$T" || break
    case "$temp" in ''|*[!0-9]*) break;; esac
    [ "$temp" -gt 0 ] || break
    [ "$temp" -ge 60000 ] && cool=1
    [ "$temp" -lt 52000 ] && cool=0
    read -r ceiling < "$G/max_freq" || break
    read -r cur < "$G/min_freq" || break
    number "$ceiling" && number "$cur" || exit 1
    if [ "$owned" = 0 ]; then
        [ "$cur" = "$original" ] || exit 1
    else
        [ "$cur" = "$owned" ] || exit 1
    fi
    if [ "$cool" = 1 ] || [ "$state" != screen_on=1 ] || [ "$ceiling" -lt "$floor" ] || [ "$floor" -le "$original" ]; then
        release_gpu || break
    elif [ "$cur" != "$floor" ]; then
        # Four-field receipts have one owned value. Return to the known
        # original before replacing that value, so a crash never leaves the
        # previous floor paired with a receipt for the next floor.
        release_gpu || break
        [ ! -e "$D/reset.pending" ] && [ ! -L "$D/reset.pending" ] || break
        next_owned=$floor
        previous_owned=$owned
        owned=$next_owned
        if ! record_gpu; then owned=$previous_owned; break; fi
        echo "$floor" > "$G/min_freq" || break
        read -r applied < "$G/min_freq" || break
        [ "$applied" = "$floor" ] || break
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

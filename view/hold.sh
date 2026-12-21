#!/bin/sh
# HOLD108 PenScheduler 1.1.3. Active only while the user has enabled hold.
D='__DIR__'
cd "$D" || exit 1
umask 077
[ -x boot.sh ] && [ ! -e reset.pending ] || exit 0
exec 9>hold.lock || exit 1
flock -n 9 || exit 0
CFG='/etc/miniapp/resources/cfg.json'
# The foreground verifies the native layout and prepares the private B configuration.
POLICY='__CLASS__'
SPEAKER="$D/assets/speaker-control.sh"
silent_only() { [ "$(cat silent_mode 2>/dev/null)" = 1 ] && [ -x "$SPEAKER" ]; }
silent_apply() { silent_only || return 0; /bin/sh "$SPEAKER" boot >/dev/null 2>&1; }
gpu_sync(){
    [ -x smooth.sh ] && [ ! -L smooth.sh ] && [ ! -L smooth.lock ] || return 0
    if [ "$(cat extreme_mode 2>/dev/null)" != 1 ]; then
        [ "$POLICY" = C ] || return 0
        case "$(cat target_fps)" in 45|48|60) ;; *) return 0;; esac
    fi
    if [ -f smooth.lock ] && [ -f gpu_session ] && read -r seen group < gpu_session && [ "$seen" = "$current" ] && [ "$group" = "$POLICY" ]; then
        (exec 8<smooth.lock && ! flock -n 8) && return 0
    fi
    ticketfile=$(mktemp ./session.XXXXXX) || return 1
    printf '%s %s\n' "$current" "$POLICY" > "$ticketfile" && mv -f "$ticketfile" gpu_session || return 1
    (setsid /bin/sh "$D/smooth.sh" "$pid" 9>&- </dev/null >/dev/null 2>&1 &)
}
mount_b(){
    [ -f cfg.json ] && [ ! -L cfg.json ] && [ -r /proc/mounts ] && [ -f "$CFG" ] || return 1
    if grep -Fq " $CFG " /proc/mounts; then [ cfg.json -ef "$CFG" ]; return $?; fi
    mount --bind "$D/cfg.json" "$CFG" && [ cfg.json -ef "$CFG" ]
}
if [ "$POLICY" = B ] && [ "${1:-}" != applied ]; then mount_b || :; fi
stamp() {
    case "$pid" in ''|*[!0-9]*) return 1;; esac
    [ -r /proc/$pid/stat ] || return 1
    read -r line < /proc/$pid/stat || return 1
    case "$line" in "$pid (miniapp) "*) ;; *) return 1;; esac
    set -- $line
    [ "$3" != Z ] && [ -n "${22}" ] || return 1
    current="$pid-${22}"
}
target() {
    if [ "$POLICY" = S ]; then fps=0; return 0; fi
    fps=$(cat target_fps 2>/dev/null) || return 1
    case "$fps" in 10|20|30|45|48|60) return 0;; *) return 1;; esac
}
active() { [ ! -e "$D/reset.pending" ] && [ -x "$D/boot.sh" ] && { [ "$POLICY" = S ] || [ -f "$D/target_fps" ]; } && [ "$D/boot.sh" -ef "$0" ]; }
restore_page() {
    forced=0
    if [ "$(cat model_mode 2>/dev/null)" = C ] && [ "$(cat model_route_v110 2>/dev/null)" = C ]; then forced=1; fi
    if [ "$forced" != 1 ]; then
        case "$(get_pcba_version)" in Almond_V0) ;; *) return 1;; esac
        digest=$(md5sum /usr/lib/libfalcon.so 2>/dev/null) || return 1
        [ "${digest%% *}" = 1605307879cae1d5038e9289e3231302 ] || return 1
    fi
    case "$(cat model_mode 2>/dev/null)" in auto|C) ;; *) return 1;; esac
    [ ! -L resume.pending ] && [ ! -L resume.ok ] || return 1
    request=$(cat /proc/sys/kernel/random/uuid) || return 1
    [ -n "$request" ] || return 1
    pending=$(mktemp ./pending.XXXXXX) || return 1
    printf '%s %s %s\n' "$expected" "$fps" "$request" > "$pending" && mv -f "$pending" resume.pending || return 1
    active || return 1
    launched=1
    miniapp_cli start 8001910000000099 restore >/dev/null 2>&1 || return 1
    for tick in 1 2 3 4; do
        sleep 1
        active && stamp && [ "$current" = "$expected" ] || return 1
        if [ -f resume.ok ] && read -r seen level interval previous ticket < resume.ok && [ "$ticket" = "$request" ] && [ "$seen" = "$expected" ] && [ "$level" = "$fps" ] && [ "$interval" = "$((1000 / fps))" ]; then
            return 0
        fi
    done
    return 1
}
apply() {
    if [ "$POLICY" = S ]; then return 0; fi
    if [ "$POLICY" = B ]; then mount_b;return $?;fi
    [ -S /var/run/miniapp-dbg.socket ] || return 1
    target || return 1
    active || return 1
    if [ "$POLICY" = C ]; then restore_page; return $?; fi
    result=$(curl -s -m 2 --unix-socket /var/run/miniapp-dbg.socket -X POST -H 'Content-Type: application/json' -d "{\"key\":\"max_fps\",\"value\":\"$fps\"}" http://localhost/setRenderConfig) || return 1
    compact=$(printf %s "$result" | tr -d '[:space:]')
    case "$compact" in
        '{"ret":0}'|'{"ret":0,'*) return 0;;
        *) return 1;;
    esac
}
pid=; handled=; misses=0; prior_screen=; last_uptime=0; wake_pending=0; retry_at=0
journal(){
    case "$1" in start|sleep|wake|resume-gap|desktop|apply-ok|apply-failed|stop) ;; *) return;; esac
    [ ! -L hold.events ] && [ ! -L hold.events.1 ] || return
    bytes=0
    if [ -f hold.events ]; then bytes=$(wc -c < hold.events 2>/dev/null || echo 0); fi
    if [ "$bytes" -gt 32768 ] 2>/dev/null; then mv -f hold.events hold.events.1 || return; fi
    printf '%s %s %s %s\n' "$(date +%s)" "$1" "${current:-none}" "${fps:-0}" >> hold.events
}
journal start
silent_apply
if [ "$(cat sleep_mode 2>/dev/null)" = 1 ] && [ -x "$D/assets/awake-helper" ]; then
    "$D/assets/awake-helper" user-on "$D/power" >/dev/null 2>&1 || :
fi
# The foreground page has already applied its requested setting.
if [ "${1:-}" = 'applied' ]; then
    pid=$(pidof miniapp 2>/dev/null)
    if stamp; then handled=$current; printf '%s 1\n' "$current" > hold.status.new && mv -f hold.status.new hold.status; fi
fi
while active; do
    read -r uptime rest < /proc/uptime || uptime=0
    now=${uptime%%.*}
    screen=$(cat /tmp/.screen_state 2>/dev/null)
    if [ "$screen" = screen_on=0 ]; then
        if [ "$prior_screen" != off ]; then journal sleep; fi
        prior_screen=off
        last_uptime=$now
        sleep 4
        continue
    fi
    if [ "$prior_screen" = off ]; then wake_pending=1; journal wake; fi
    if [ "$last_uptime" -gt 0 ] && [ "$((now-last_uptime))" -gt 15 ]; then wake_pending=1; journal resume-gap; fi
    prior_screen=on; last_uptime=$now
    if [ "$wake_pending" = 1 ] && [ "$now" -ge "$retry_at" ]; then handled=; fi
    if ! stamp; then
        pid=$(pidof miniapp 2>/dev/null)
        if ! stamp; then
            misses=$((misses+1)); [ "$misses" -lt 40 ] || exit 1
            sleep 3; continue
        fi
        misses=0
    fi
    if [ "$handled" != "$current" ]; then
        expected=$current; ok=0; launched=0
        target || exit 1
        journal desktop
        delays='1 2 4 8'
        if [ "$POLICY" = C ]; then delays='5 6'; fi
        for delay in $delays; do
            sleep "$delay"
            active || exit 0
            stamp && [ "$current" = "$expected" ] || break
            if apply; then ok=1; break; fi
            [ "$launched" = 1 ] && break
        done
        active || exit 0
        if stamp && [ "$current" = "$expected" ]; then
            printf '%s %s\n' "$current" "$ok" > hold.status.new && mv -f hold.status.new hold.status
            handled=$expected
            if [ "$ok" = 1 ]; then
                wake_pending=0; retry_at=0; journal apply-ok
            else
                journal apply-failed
                if [ "$wake_pending" = 1 ]; then retry_at=$((now+60)); else exit 1; fi
            fi
        fi
    fi
    if [ "$handled" = "$current" ] && active; then [ "$POLICY" = S ] || gpu_sync; fi
    sleep 4
done
exit 0

#!/bin/sh
# PenScheduler adapter for Magniswan/kill-speaker. No polling touches HP/BT.
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
assets=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
data=${assets%/assets}
state=/run/pen-speaker-control
loader=/lib/ld-linux-aarch64.so.1
route() { "$loader" "$assets/speaker-route" "$1"; }
# Never trust inherited paths (the dynamic loader's /proc/self/exe is not us).
# Recorder failures are independent of the existing control transaction.
unset PS_SPEAKER_DIAG_DIR
prepare_diagnostics() {
    case "$data" in
        /userdata/miniapp/data/mini_app/pkg/8001910000000099/data|/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data|/userdata/secondary/miniapp/data/mini_app/pkg/8001910000000099/data|/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data) ;;
        *) return 1;;
    esac
    candidate="$data/audio-diagnostics"
    prefix=
    saved_ifs=$IFS; IFS=/; set -- $candidate; IFS=$saved_ifs
    for part do
        [ -n "$part" ] || continue
        prefix="$prefix/$part"
        if [ "$prefix" = "$candidate" ] && [ ! -e "$prefix" ] && [ ! -L "$prefix" ]; then
            mkdir -m 700 "$prefix" || return 1
        fi
        [ ! -L "$prefix" ] && [ -d "$prefix" ] || return 1
        [ "$(stat -c '%u' "$prefix")" = 0 ] || return 1
        mode=$(stat -c '%a' "$prefix") || return 1
        case "$mode" in *[!0-7]*|'') return 1;; esac
        [ "$((0$mode & 0022))" = 0 ] || return 1
    done
    [ "$(stat -c '%u:%a' "$candidate")" = '0:700' ] || return 1
    PS_SPEAKER_DIAG_DIR=$candidate
    export PS_SPEAKER_DIAG_DIR
}
resetting() { [ -e "$data/reset.pending" ] || [ -L "$data/reset.pending" ]; }
case "${1:-}" in
    boot) resetting && exit 0;;
    disable) if resetting; then echo 'error stopped'; exit 0; fi;;
esac
[ "$(id -u)" = 0 ] || { echo 'error permission'; exit 0; }
prepare_diagnostics || echo 'speaker-recorder: unsafe or unavailable directory' >&2
mkdir -p "$state"
[ ! -L "$state" ] && [ "$(stat -c '%u:%a' "$state")" = '0:700' ] || { echo 'error permission'; exit 0; }

# A PID alone is not ownership. Match start time and the complete argument list;
# never signal a reused PID or another installation's process.
stamp() {
    [ -r "/proc/$1/stat" ] || return 1
    statline=$(cat "/proc/$1/stat") || return 1
    set -- ${statline##*) }
    [ "$#" -ge 20 ] || return 1
    shift 19
    printf '%s' "$1"
}
record() {
    tick=$(stamp "$1") || return 1
    printf '%s %s\n' "$1" "$tick" > "$state/$2.next"
    mv -f "$state/$2.next" "$state/$2"
}
owned() {
    [ ! -L "$state/$1" ] && [ -f "$state/$1" ] || return 1
    read -r owner birth extra < "$state/$1" || return 1
    case "$owner:$birth" in *[!0-9:]*|:*|*:) return 1;; esac
    [ -z "${extra:-}" ] && [ "$owner" -gt 1 ] || return 1
    [ "$(stamp "$owner")" = "$birth" ] || return 1
    args=$(tr '\000' '\n' < "/proc/$owner/cmdline") || return 1
    case "$1" in
        holder.pid) expected=$(printf '%s\n%s\nhold' "$loader" "$assets/speaker-route");;
        watcher.pid) expected=$(printf '/bin/sh\n%s\n__watch' "$assets/speaker-control.sh");;
        *) return 1;;
    esac
    [ "$args" = "$expected" ]
}
stop_owned() {
    if owned "$1"; then
        kill -TERM "$owner" 2>/dev/null || :
        for attempt in 1 2 3 4 5 6 7 8 9 10; do
            owned "$1" || return 0
            sleep 0.05
        done
        return 1
    fi
}

# The watcher repairs process death only while this explicit runtime intent
# exists. A read-only status never enables it; boot also requires silent_mode=1.
if [ "${1:-}" = __watch ]; then
    [ ! -L "$state/watcher.lock" ] || exit 1
    exec 8>"$state/watcher.lock"
    flock -n 8 || exit 0
    record "$$" watcher.pid || exit 1
    cleanup() {
        if [ -n "${sleeper:-}" ]; then kill -TERM "$sleeper" 2>/dev/null || :; wait "$sleeper" 2>/dev/null || :; fi
        stop_owned holder.pid || :
        if [ -n "${child:-}" ] && ! kill -0 "$child" 2>/dev/null; then wait "$child" 2>/dev/null || :; fi
        if owned watcher.pid && [ "$owner" = "$$" ]; then rm -f "$state/watcher.pid"; fi
    }
    trap 'exit 0' TERM INT
    trap cleanup EXIT
    while [ -f "$state/enabled" ] && [ ! -L "$state/enabled" ] && ! resetting; do
        # Serialize only the short check/spawn with restore. Never keep the
        # transaction lock while waiting or while the holder runs.
        [ ! -L "$state/transaction" ] || exit 1
        exec 9>"$state/transaction"
        if flock -n 9; then
            if [ -f "$state/enabled" ] && [ ! -L "$state/enabled" ] && ! resetting; then
                current=$(timeout -k 1 2 "$loader" "$assets/speaker-route" status 8>&- 9>&-) || current=error
                if [ "$current" != blocked ] && ! owned holder.pid; then
                    if [ -n "${child:-}" ] && ! kill -0 "$child" 2>/dev/null; then wait "$child" 2>/dev/null || :; fi
                    "$loader" "$assets/speaker-route" hold </dev/null >/dev/null 2>&1 8>&- 9>&- &
                    child=$!
                    record "$child" holder.pid || :
                fi
            fi
            flock -u 9
        fi
        exec 9>&-
        # One bounded, low frequency process health check; native holder
        # performs control/driver checks without shell polling.
        sleep 30 8>&- &
        sleeper=$!
        wait "$sleeper" || :
        sleeper=
    done
    exit 0
fi

case "${1:-}" in status|disable|restore|boot) ;; *) echo 'error command'; exit 0;; esac
[ ! -L "$state/transaction" ] || exit 1
exec 9>"$state/transaction"
# Explicit restore may meet the watcher's short status/spawn transaction.
# Wait at most one second rather than randomly failing the reset; never steal
# a lock from a slow or stuck operation. Ordinary status remains nonblocking.
if [ "$1" = restore ]; then
    acquired=
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        if flock -n 9; then acquired=1; break; fi
        sleep 0.05
    done
    [ -n "$acquired" ] || { echo 'error busy'; exit 0; }
else
    flock -n 9 || { echo 'error busy'; exit 0; }
fi

stop_owned_retry() {
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
        stop_owned "$1" && return 0
        sleep 0.05
    done
    return 1
}

# Cancel repair before any restore attempt, including an unsupported/dead
# driver. Retain the baseline and report failure if hardware cannot restore.
if [ "$1" = restore ]; then
    rm -f "$state/enabled"
    stop_owned_retry watcher.pid || { echo 'error busy'; exit 0; }
    stop_owned_retry holder.pid || { echo 'error busy'; exit 0; }
fi
current=$(route status) || {
    result=$?
    if [ "$result" = 2 ] && [ "$1" = restore ] &&
       [ ! -e "$state/previous" ] && [ ! -L "$state/previous" ] &&
       [ ! -e "$state/route.sock" ] && [ ! -L "$state/route.sock" ]; then
        rm -f "$state/holder.pid" "$state/watcher.pid"
        echo 'ready integrated'
    elif [ "$result" = 2 ] &&
         { [ -e "$state/previous" ] || [ -L "$state/previous" ] ||
           [ -e "$state/route.sock" ] || [ -L "$state/route.sock" ] ||
           [ -e "$state/enabled" ] || owned watcher.pid || owned holder.pid; }; then
        echo 'error route'
    elif [ "$result" = 2 ]; then echo 'error unsupported'; else echo 'error route'; fi
    exit 0
}
disable() {
    resetting && return 1
    [ ! -L "$state/enabled" ] || return 1
    : > "$state/enabled"
    if [ "$current" != blocked ] && owned holder.pid; then
        # Reassert OFF inside the verified existing holder. Never restore its
        # baseline or kill a live owner merely because a repair was rejected.
        current=$(route repair) || return 1
        [ "$current" = blocked ] || return 1
    fi
    if [ "$current" != blocked ] && ! owned holder.pid; then
        setsid "$loader" "$assets/speaker-route" hold </dev/null >/dev/null 2>&1 9>&- &
        launched=$!
        record "$launched" holder.pid || {
            rm -f "$state/enabled"
            kill -TERM "$launched" 2>/dev/null || :
            return 1
        }
    fi
    setsid /bin/sh "$assets/speaker-control.sh" __watch </dev/null >/dev/null 2>&1 9>&- &
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
        current=$(route status) || current=error
        [ "$current" != blocked ] || return 0
        sleep 0.05
    done
    # Failed enable must not become a delayed surprise after the UI reports
    # failure. Preserve SAVED for a later explicit restore.
    rm -f "$state/enabled"
    stop_owned watcher.pid || :
    stop_owned holder.pid || :
    return 1
}
case "$1" in
    status) ;;
    disable) disable || { echo 'error route'; exit 0; } ;;
    restore)
        route restore || { echo 'error route'; exit 0; }
        rm -f "$state/holder.pid" "$state/watcher.pid" "$state/holder.pid.next" "$state/watcher.pid.next"
        ;;
    boot)
        [ ! -L "$data/silent_mode" ] && [ "$(cat "$data/silent_mode" 2>/dev/null)" = 1 ] || exit 0
        disable || { echo 'error route'; exit 1; }
        ;;
esac
current=$(route status) || { echo 'error route'; exit 0; }
# A lost holder can leave a repair watcher before its next retry. Do not let
# reset callers mistake this runtime intent for an already released state.
if [ "$1" = status ] && [ "$current" = ready ] &&
   { [ -e "$state/enabled" ] || owned watcher.pid || owned holder.pid; }; then
    current=interrupted
fi
printf '%s integrated\n' "$current"

#!/bin/sh
# PenScheduler adapter for Magniswan/kill-speaker; native lock/restore protocol retained.
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
assets=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
data=${assets%/assets}
state=/run/pen-speaker-control
loader=/lib/ld-linux-aarch64.so.1
route() { "$loader" "$assets/speaker-route" "$1"; }
[ "$(id -u)" = 0 ] || { echo 'error permission'; exit 0; }
mkdir -p "$state"
[ ! -L "$state" ] && [ "$(stat -c '%u:%a' "$state")" = '0:700' ] || { echo 'error permission'; exit 0; }
[ ! -L "$state/transaction" ] || exit 1
exec 9>"$state/transaction"
flock -n 9 || { echo 'error busy'; exit 0; }
current=$(route status) || {
    result=$?
    if [ "$result" = 2 ]; then echo 'error unsupported'; else echo 'error route'; fi
    exit 0
}
disable() {
    [ "$current" != blocked ] || return 0
    setsid "$loader" "$assets/speaker-route" hold </dev/null >/dev/null 2>&1 9>&- &
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
        current=$(route status) || return 1
        [ "$current" != blocked ] || return 0
        sleep 0.05
    done
    return 1
}
case "${1:-}" in
    status) ;;
    disable) disable || { echo 'error route'; exit 0; } ;;
    restore) route restore || { echo 'error route'; exit 0; } ;;
    boot)
        [ ! -L "$data/silent_mode" ] && [ "$(cat "$data/silent_mode" 2>/dev/null)" = 1 ] || exit 0
        disable || { echo 'error route'; exit 1; }
        ;;
    *) echo 'error command'; exit 0 ;;
esac
current=$(route status) || { echo 'error route'; exit 0; }
printf '%s integrated\n' "$current"

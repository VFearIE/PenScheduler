#!/bin/sh
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin

state=/run/pen-speaker-control
installed=/userdata/pen-speaker-control
boot=/userdata/rockchip-test/power_lost_test.sh
boot_init=/etc/init.d/S99-auto-reboot
boot_signature=ff627473ef7bdb2804c896419e3ded6e5d39ec1172ac73c1fdc195f588c38d9f
assets=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
loader=/lib/ld-linux-aarch64.so.1

route() {
    "$loader" "$assets/speaker-route" "$1"
}

boot_template() {
    printf '%s\n' '#!/bin/sh' '# pen-speaker-control v1'
    printf '%s\n' "[ ! -f '$installed/speaker-control.sh' ] || /bin/sh '$installed/speaker-control.sh' boot"
}

boot_state() {
    board=$(tr '\000' '\n' 2>/dev/null </proc/device-tree/compatible | head -n 1)
    if [ "$board" != rockchip,rk3562-orange-v10 ]; then
        echo unavailable
        return
    fi
    signature=$(sha256sum "$boot_init" 2>/dev/null) || signature=
    if [ "${signature%% *}" != "$boot_signature" ] || [ -L "${boot%/*}" ]; then
        echo unavailable
    elif [ -f "$boot" ] && [ ! -L "$boot" ] && boot_template | cmp -s - "$boot"; then
        echo on
    elif [ -e "$boot" ] || [ -L "$boot" ]; then
        echo unavailable
    else
        echo off
    fi
}

enable_boot() {
    case "$(boot_state)" in
        on) return ;;
        unavailable) return 1 ;;
    esac
    mkdir -p "$installed" "${boot%/*}" || return 1
    [ ! -L "$installed" ] && [ "$(stat -c '%u:%a' "$installed")" = '0:700' ] || return 1
    cp "$assets/speaker-control.sh" "$installed/control.next" &&
        cp "$assets/speaker-route" "$installed/route.next" &&
        mv -f "$installed/control.next" "$installed/speaker-control.sh" &&
        mv -f "$installed/route.next" "$installed/speaker-route" &&
        sync -f "$installed" || return 1
    temporary=$(mktemp "${boot%/*}/.speaker-XXXXXX") || return 1
    # Commit by linking so a firmware test script created concurrently still wins.
    if ! boot_template >"$temporary" || ! ln "$temporary" "$boot"; then
        rm -f "$temporary"
        return 1
    fi
    rm -f "$temporary"
    sync -f "${boot%/*}"
}

disable() {
    [ "$1" != blocked ] || return 0
    setsid "$loader" "$assets/speaker-route" hold </dev/null >/dev/null 2>&1 9>&- &
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
        current=$(route status) || return 1
        [ "$current" != blocked ] || return 0
        sleep 0.05
    done
    return 1
}

if [ "$(id -u)" != 0 ]; then
    echo 'error permission'
    exit 0
fi
mkdir -p "$state"
[ ! -L "$state" ] && [ "$(stat -c '%u:%a' "$state")" = '0:700' ] || exit 1
exec 9>"$state/transaction"
if [ "${1:-}" = boot ]; then
    flock 9
else
    flock -n 9 || { echo 'error busy'; exit 0; }
fi

current=$(route status) || {
    result=$?
    if [ "$result" = 2 ]; then echo 'error unsupported'; else echo 'error route'; fi
    exit 0
}
case "${1:-}" in
    status) ;;
    disable) disable "$current" || { echo 'error route'; exit 0; } ;;
    restore) route restore || { echo 'error route'; exit 0; } ;;
    auto-on) enable_boot || { echo 'error boot'; exit 0; } ;;
    auto-off)
        case "$(boot_state)" in
            on)
                if ! rm "$boot" || ! sync -f "${boot%/*}"; then
                    echo 'error boot'
                    exit 0
                fi
                rm -f "$installed/speaker-control.sh" "$installed/speaker-route"
                rmdir "$installed" 2>/dev/null || :
                ;;
            unavailable) echo 'error boot'; exit 0 ;;
        esac
        ;;
    boot)
        [ "$(boot_state)" = on ] || exit 0
        disable "$current"
        exit
        ;;
    *) exit 2 ;;
esac
current=$(route status) || { echo 'error route'; exit 0; }
printf '%s %s\n' "$current" "$(boot_state)"

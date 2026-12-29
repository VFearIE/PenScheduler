#!/bin/sh
# TOUCH116v2 selected touch factor replay after FPS confirmation; no wake trigger.
D='__DIR__'
cd "$D" || exit 1
[ ! -e reset.pending ] && [ ! -L reset.pending ] && [ -x boot.sh ] && [ ! -L boot.sh ] || exit 0
[ ! -L touch_gain_mode ] && [ "$(cat touch_gain_mode 2>/dev/null)" = 1 ] || exit 0
umask 077
exec 9>touch-boot.lock || exit 1
flock -n 9 || exit 0
for tick in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
 [ ! -e reset.pending ] && [ -x boot.sh ] || exit 0
 p=$(pidof miniapp)
 case "$p" in ''|*[!0-9]*) sleep 2;continue;; esac
 read -r line < /proc/$p/stat || exit 1
 set -- $line
 [ "$3" != Z ] || exit 1
 stamp="$p-${22}"
 # Both scripts share the same application window. Wait until FPS recovery
 # for this process finishes, rather than navigating two pages at once.
 ready=0
 if [ -f hold.status ]; then
  held=; applied=
  read -r held applied < hold.status || :
  if [ "$held" = "$stamp" ] && [ "$applied" = 1 ]; then ready=1; fi
 fi
 [ "$ready" = 1 ] || { sleep 2;continue; }
 ticket=$(cat /proc/sys/kernel/random/uuid) || exit 1
 [ ! -L touch.pending ] || exit 1
 t=$(mktemp ./touch-pending.XXXXXX) || exit 1
 printf '%s %s\n' "$stamp" "$ticket" > "$t" && mv -f "$t" touch.pending || exit 1
 miniapp_cli start 8001910000000099 touch_restore >/dev/null 2>&1 || exit 1
 for wait in 1 2 3 4; do
  sleep 1
  [ ! -e reset.pending ] && [ -x boot.sh ] || exit 0
  got=; result=; reason=; actual=
  read -r got result reason actual < touch.resume 2>/dev/null || :
  [ "$got" = "$ticket" ] || continue
  [ "$result" = confirmed ] && exit 0
  exit 1
 done
 exit 1
done
exit 1

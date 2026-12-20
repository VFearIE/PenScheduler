async function reloadDesktop(){
    // Explicit desktop-only action. init, watchdog policy and boot counters remain untouched.
    const target=await sh(`p=$(pidof miniapp 2>/dev/null)
case "$p" in ''|*[!0-9]*) exit 1;; esac
read -r state < /proc/$p/stat || exit 1
case "$state" in "$p (miniapp) "*) ;; *) exit 1;; esac
set -- $state
[ "$p" -gt 1 ] && [ "$3" != Z ] && [ -n "\${22}" ] || exit 1
printf 'DESKTOP %s %s\\n' "$p" "\${22}"`)
    const match=/^DESKTOP (\d+) (\d+)$/.exec(target)
    if(!match)return false
    const pid=match[1],born=match[2]
    return await sh(`(sleep 1
read -r state < /proc/${pid}/stat || exit 1
case "$state" in "${pid} (miniapp) "*) ;; *) exit 1;; esac
set -- $state
[ "\${22}" = ${born} ] || exit 1
kill -9 ${pid}
) </dev/null >/dev/null 2>&1 &
echo RELOAD_QUEUED`)==='RELOAD_QUEUED'
}

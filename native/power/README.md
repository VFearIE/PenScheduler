# Shared keepawake core (PenScheduler 1.1.3)

`awake-helper` is an independent static aarch64 executable. It needs root and the reviewed stock OS. It does not depend on FPS JSAPI, audio playback state or application UI lifetime.

## Integration

Build with `python3 tools/power_build.py --out /tmp/power-stage`. The helper links both `native/power/awake.c` and `native/power/profiles.c`; direct compiler invocations must include both. Cross builds accept `--zig PATH` / `ZIG_EXE`, or `--cc` aarch64 musl compiler. The build rejects the wrong ELF architecture and any PT_INTERP. Package `awake-helper` at `assets/awake-helper`; copy mode0700 into app data assets and alongside `data/assist/psassist` as `data/assist/awake-helper` before starting assist.

Pass the canonical private root `APP_DATA/power`. Final directory is root-owned0700; helper rejects symlinks in every path component, path traversal, spaces and writable lock/state files. Existing canonical `/userdisk/.../data` parents are0755 on both observed pens. `/data` aliases are rejected. Main bootstrap must call `maintain` unconditionally even if FPS native support or hold-at-boot is off. `reset` must succeed before removing helper/state.

```
awake-helper status ROOT
awake-helper probe ROOT
awake-helper user-on ROOT
awake-helper user-off ROOT
awake-helper maintain ROOT
awake-helper assist-acquire ROOT PID START_TICKS TTL_SECONDS
awake-helper assist-renew ROOT PID START_TICKS TTL_SECONDS
awake-helper assist-release ROOT PID START_TICKS
awake-helper reset ROOT
```

Each emits one JSON record `{ok, protected, user, assist, profile, reason, service_pid}`. Nonzero exit means failure. UI must separate intent (`user`) from effective protection (`protected`). A failed acquisition is never reported protected. `user-on` rolls back newly saved intent when installation fails. Persistent state is `ROOT/user.intent`. Lease TTL is5..3600 seconds, CLOCK_BOOTTIME and boot-ID bound. Assist uses90 seconds and refreshes at most every10 seconds including reconnect; owner death invalidates it immediately. Reset/release/expiry cannot be undone by renew. Explicit acquisition is required for a new session.

User-off cannot revoke an active assist; assist-release cannot revoke user intent. Only the last owner leaving restores the original runtime state. Main and assist can run different copies of the binary and still operate the same service.

## Exact support

The approved append-only profile indexes are X7 `RK3562_Y02_V0`=0, P5 `Almond_V0`=1 and X7P longlife `RK3562_Y02-1_V0`=2. The complete ordered, NUL-terminated compatible list must match: X7 `[rockchip,rk3562-y02-v10, rockchip,rk3562]`, P5 `[rockchip,rk3566-almond-v2, rockchip,rk3566]`, longlife `[rockchip,rk3562-y02-1-v10, rockchip,rk3562]`. Missing/wrong SoC, other board revisions, extra strings, reordered strings and malformed terminators are rejected. Hostname, MAC and network addresses are evidence only and never compiled into profiles.

Exact bytes of `system_sleep_wakeup`, actual `input-event-daemon.conf` and `input-event-handle` must also match captured originals. This does not imply support for every Y02-1 firmware or every RK3562/RK3566 board. Longlife has570/600/1200-second idle entries without the original X7's `freq_adj low`; it still follows the reviewed screen/Wi-Fi/BT/mem/RTC stock sleep path. No new frequency or radio writes are introduced. A modified idle timeout/config or firmware update requires reviewing a new profile. Profile sources are external `evidence/baseline/{x,p}` and `evidence/longlife`; `tools/power_profiles.py` regenerates `profiles.c` only after review. When acquiring new evidence through old ADB, use binary-safe transfer and compare device SHA256: PTY `shell cat` can convert LF to CRLF and must not be treated as original bytes.

Unsupported boards/configs, an existing foreign sleep-script mount, an already running stock sleep script, or missing/ambiguous/already paused input daemon refuse installation without dismantling another owner.

## Transaction and recovery

A per-root command lock serializes owners, a per-root service lock serializes cleanup, and a global `/run/penscheduler-awake-113.lock` prevents different roots competing over the same stock target. The detached service snapshots exact idle-daemon PID/start/executable inode. It creates an independent watcher and receives its ready acknowledgement **before** the first STOP or bind mutation.

It pauses exactly that input daemon using pidfd where available, revalidating start/inode on older kernels. This prevents original idle dim/off/`freq_adj low` actions. It bind-mounts a private consume-only script on the exact reviewed `system_sleep_wakeup` file. Historical sleep requests exit0 immediately. They never wait for release or execute the stock script later. No permanent root filesystem remount or stock file write occurs.

Watcher heartbeat timeout is4 seconds. The service monitors owner lifetimes and guard identities every200ms. A dead service gives watcher EOF; a hung/stopped service is terminated by exact owned PID/start/inode before rollback, preventing delayed setup after cleanup. Watcher retains global/service locks until rollback completes. It queues stock USR1 reload/timer reset before CONT of only the daemon it paused, then unmounts only matching mount-ID **and** private wrapper inode. It never unmounts a foreign replacement or resumes an initially paused process. Cleanup does not execute any sleep, poweroff, reboot or old request. Original input configuration is never rewritten. Before STOP and bind, a durable `cleanup.receipt` stores the boot ID, exact idle identity, wrapper inode, mount ID and mutation intents. USR1/CONT results and the resumed process state are checked. EBUSY, signal failure or still-paused state retains receipt and both locks; watcher retries every200ms. User-off/reset/assist-release returns `ok:false` and nonzero while pending. If service and watcher both die, the next off/reset/maintain/acquire recovers only that receipt before any new preflight. Reset must never delete state/helper on failure.

No fake `mp3playing`, music, OTA or call markers are created or deleted. No screen brightness/off/on, Wi-Fi/BT, RTC, CPU min/max/governor, DDR, NPU or thermal node is written. Existing frequency policy is retained; prevention of automatic idle low is the only frequency effect. Already-low state is retained without forcing high. `freq_adj high` was deliberately avoided because the captured X7 script also forces DDR/CPU performance and NPU800MHz.

## Assist

`tools/assist_power.h` invokes the verified private sidecar through fixed argv, derives the canonical sibling power root, and owns only its PID/start lease. It validates helper root ownership and executable inode, then revalidates before exec. Guard acquisition occurs before registration/network I/O. Failure leaves `power.status=not-protected` and ends without registration. Protection remains through connecting, long poll, reconnect, command execution and server stop. Lease release follows server stop and transport closure. If release fails, assist keeps its session flock and reports `cleanup-pending`, retrying only release until verified complete before reporting ENDED. Missing/changed helper or reset causes renewal failure and session termination. Old1.1.2 guard residue is inspected only; active/ambiguous legacy mount/lease is never dismantled.

## Validation

`python3 tools/power_test.py`:39 end-to-end safety checks (all original31 retained plus8 longlife checks) against production state machine, plus19 pure identity/index/output checks linked directly with `profiles.c`. Longlife tests exercise exact byte rejection for each of the three files, wrong SoC/board refusal, profile output and expiring assist recovery. The production state-machine checks use mock sysfs/mount/signals and real process identities. Tests include overlapping owners, deadline expiry, owner death, reused PID, both-owner reset and denied resurrection, service SIGKILL, heartbeat stall with exact service termination before cleanup, no late reapply, different-inode sidecar sharing, mount failure rollback, third-party STOP/config/mount-ID preservation and no fake audio markers. PRoot hides actual job-stop state, so test signals are mocked; stock tests below verify real signals. Tests serialize their temporary workspace.

`gcc -static -std=c11 -Os -Wall -Wextra -Werror -o /tmp/assist-power-test tools/assist_power_test.c && /tmp/assist-power-test`: canonical sidecar paths, explicit missing-helper failure, normal acquire/renew/release argv and preservation of legacy owners. `assist_native_test.c` also passes the existing command deadline checks. Production assist compiles with strict warnings.

The initial10-second experiments passed on both online pens: X7 PID1363/start615 and P5 PID1732/start1702 changed S→T→S, temporary binds expired, screen_on1/WLAN up and stock/config/sys_config checksums remained unchanged. A later repeat overwrote those raw JSONs: P5 passed; X7 had already auto-screened-off and the then-version refused userspace CPU policy. That unnecessary refusal is removed in current core, retaining low/display state. Final receipt/P0 changes are locally verified only; no further device writes were performed after the integration freeze. Current raw `evidence/power-live/{x,p}-bounded-lease.json` honestly records the repeat, including X7 refusal. Old stock ADB returns host rc0 even for remote errors here; JSON `ok` is authoritative. Every device write was preceded by board+MAC verification. No stock sleep/display/network/audio action was invoked.

## Longlife bounded validation

A standalone static helper (129968 bytes, SHA256 `f2db6be494bf1ffbe57ad74a16f8ae3e8c2ede8742f111ac50a3be659e40381b`) passed a real10-second assist expiry test on the reviewed longlife firmware. Idle PID/start stayed identical and changed S→T→S. The temporary stock sleep bind disappeared, the complete mount table returned to its prior contents, all five sleep/config/handle/inittab/sys_config SHA256 values remained unchanged, boot ID stayed unchanged and no cleanup receipt remained. Service and its independent watcher were captured while held and both exited. The kernel lacks the optional proc children file; watcher evidence uses the two live helper processes plus the reviewed fork path. The existing miniapp PID/start served only as a read-only lease owner; expiry remained10 seconds with no renewals or persistent user intent.

The initial candidate was safely refused by probe because old ADB's PTY had converted backup newlines. Evidence was recaptured using Base64 and verified against device SHA256 before the successful candidate. No failed probe mutated idle/mount state. Temporary test directories were removed after verified rollback. The now-unused global lock file is intentionally retained so its inode cannot be replaced under a concurrent owner. Raw test output and device evidence remain outside the repository under `evidence/longlife`. No app overwrite, AMR build/install, stock sleep execution, reboot, poweroff, playback or volume change was performed for this validation. Bluetooth connection survival, manual input while paused, persistent startup and long-duration behavior remain unvalidated.

## Limits requiring honest presentation

Pausing the idle daemon also pauses its configured key/switch, gsensor and LCD-ESD handlers. Falcon's independent manual screen handling is not modified, but manual-off behavior has not been live-tested. Do not promise manual touch/key behavior identical to stock while protected. This implementation targets automatic idle actions, not physical forced power-off, battery safety shutdown, thermal safety or arbitrary direct kernel suspend by an unrelated root process. It does not clear preexisting RTC alarms or acquire a kernel wakelock; it prevents the approved stock path from setting alarms or suspending Wi-Fi/BT/mem. No claim of all-day endurance, actual deep-sleep prevention under every service, reboot persistence on device, or final app-install validation is made. Bootstrap packaging is owned by the main integration and final app installation awaits the user.

热修：input_config_match.h只忽略[Idle]定时器前缀的十进制秒数，不改变配置文件；原exact配置继续接受。校验不写死时间差，以兼容原厂运行时生成的参数。其他内容仍按对应profile核对。见docs/HOTFIX-1.1.3-SLEEP.md。

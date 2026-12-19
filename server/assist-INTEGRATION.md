# PenScheduler 1.1.0 developer assistance

The user opens assistance with five version taps and explicitly generates a six-digit code. A detached root daemon owns a session independently of the app. It installs no boot hook or inbound listener. The default lifetime is 7200 seconds; only device-side manual renewal extends it. Renewal preserves the visible code and session, rotates the device bearer, and reports completion only after a verified server acknowledgement. The UI blocks repeated operations while waiting. App hide/back/death stops GUI polling only. Device cancellation, authenticated developer `stop`, or expiry ends the session.

## Build and package

```sh
# aarch64 Alpine/musl
python3 tools/assist_build.py --cc cc --out .build/assist
# Other hosts: Zig 0.13.0
python3 tools/assist_build.py --zig /path/to/zig --out .build/assist
sh build.sh
```

The helper is a static ELF64 aarch64 executable. The pen needs curl with HTTPS, TLS 1.2, CA-bundle and config-file support. The bundled CA comes from the build system trust store. There is no insecure TLS fallback. Package resources `assist-device` and `assist-ca.pem` are covered by manifest size/MD5 entries. Main copies them from the active application slot to private `data/assist/{psassist,ca.pem}`. An active helper inode must never be replaced: preserve a live session or cancel with the old executable and wait for cleanup. The application takes the singleton lock before replacing ended resources.

## Device executable

```text
psassist start PRIVATE_DIR https://log.676767767.xyz PRIVATE_CA_FILE
psassist status PRIVATE_DIR
psassist renew PRIVATE_DIR
psassist renew-status PRIVATE_DIR
psassist cancel PRIVATE_DIR
```

`start` returns STARTED/ALREADY; it never returns a code before registration ACK. `status` is ENDED, CONNECTING, or five lines: PSA1, connected/reconnecting, code, remaining seconds, waiting/paired. PID, process start time and executable inode must agree. `renew` enqueues a private control request; `renew-status` is PENDING or CONFIRMED after server ACK and updated local state. `cancel` returns OK when enqueued; allow cleanup to reach ENDED before starting a new generation.

Private directory ownership/mode is checked, symlink components rejected, files mode0600, executable mode0700. Credentials, commands and codes do not enter argv or application event logs. Command children close inherited descriptors, use a fixed environment and have no interactive stdin. Timing uses CLOCK_BOOTTIME, including suspend.

## Transport and service

Broker `server/assist.py` listens only on loopback3101 behind verified HTTPS. Log/admin service remains3100. Use `handle /assist/*` in the TLS proxy, preserving the path and overwriting trusted scheme/source headers. Session state and command results remain in broker memory; a broker restart revokes sessions.

An independent operator credential is required: ASSIST_OPERATOR_TOKEN from a protected environment file, never the six-digit code. Device requests carry session, bearer and increasing sequence; registration and polling also carry an optional bounded board identifier. Fixed wire responses echo the sequence/session. Only one bounded command is outstanding; command requests are not blindly retried. Existing TLS/secrets libraries provide cryptography; hex is only transport encoding.

The code is single-use for initial operator pairing and remains displayed unchanged after pairing/renewal. Rate limits include account-wide pairing attempts, bounded registrations and maximum session count. Current device bearer can retire the previous bearer; renewal has a bounded recovery window for a lost ACK. Operators cannot renew device consent.

```sh
python3 tools/assist_cli.py --url https://log.676767767.xyz
```

CLI reads the operator token from ASSIST_OPERATOR_TOKEN or hidden input, then a hidden pairing code. `:status`, `:stop`, `:quit` manage the connection. Commands run as independent `/bin/sh -c` invocations, at most4096 UTF-8 bytes,8 seconds and32KiB combined output. No PTY, interactive stdin, persistent cwd/export, job control or SSH protocol is provided. Authorized root is not a sandbox and completed system changes cannot be undone by session revocation.

## Web management

The SSH-labelled button opens assistance, not SSH. Total admin login uses Turnstile/password and a fixed168-hour HttpOnly/Secure/SameSite Cookie with server-side digest persistence and revocation. Assistance requires a separate password, Turnstile, short-lived HttpOnly Cookie and CSRF. Browser never receives the operator token. Loopback operator-only `assist_management.py` exposes device list/pair/status/command/stop/rename using the same outbound sessions as the CLI. Known board identifiers supply model labels; manual aliases are session-scoped.

The console maintains terminal history/screenshots only in page memory, clearing on browser reload. Shortcut clicks fill the command input and do not execute. Screenshots transfer in bounded chunks, appear below pairing and open in an independent zoom/download viewer. Logs group by exact board string and lazily load25 entries while retaining ratios.

## Session power guard and incident

Exact reviewed P5/X7 stock power-script bytes are matched before a temporary bind-mount guard is installed. Foreign mounts, running original sleep scripts and unknown profiles are not modified. The guard keeps screen-off behavior while deferring network shutdown/suspend for the consent session, with a timed wakelock when available. A watcher cleans only the owned mount ID/inode on cancellation, expiry or daemon death. Unknown profiles retain assistance with normal reconnect behavior, without a promise of screen-off networking.

Early testing replayed pending stock sleep requests after session teardown. Both pens subsequently entered their stock RTC Poweroff branch. This replay was removed: old requests are consumed and never executed on teardown; future system requests use the restored original path. No original system-script bytes are written. See RELEASE-1.1.0.md for times, evidence and untested long-duration behavior. Do not manually invoke stock sleep/poweroff as a routine connection test.

## Verification and limits

```sh
python3 server/assist_test.py
node tools/assist_view_test.mjs
cc -std=c11 -O2 -Wall -Wextra -Werror -o /tmp/assist-power-test tools/assist_power_test.c
/tmp/assist-power-test
PYTHONPATH=server python3 -m unittest discover -s server -p test_shell.py
```

Root-only daemon/TLS tests need a disposable sandbox. Power tests mock mounts/sysfs; no actual suspend or power action runs. Local and real-device evidence are distinguished in RELEASE-1.1.0.md. X3S and native portrait hardware were unavailable. Logs are bounded and cannot diagnose every possible failure. Test certificates/tokens are ephemeral and not distributed.

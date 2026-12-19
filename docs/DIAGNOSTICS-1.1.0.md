# Runtime diagnostics 1.1.0

This change provides useful broad evidence, not a guarantee that every problem can be diagnosed. A killed process cannot log its own final instruction; power loss can precede persistence; firmware may hide kernel/pstore evidence; rolling windows discard old events; native corruption can occur before the JS logger starts. X3S has no physical validation in this task. The new collector is passive and never loads fpsctl, calls the debug socket, changes FPS, runs an assistance command, or alters system state.

## Owned implementation

- `view/journal.js`: standalone concatenated JS (`createJournal`, `journalFor`), no import/bridge/native side effects at load.
- `src/lib/report.js`: existing `collectInfo(read, active, deadline)` remains valid. Optional fourth argument `{runtime:true,dir}` attaches `runtime`; `collectRuntimeInfo(read,dir,active,budget)` is separately exported.
- `view/network.js`: existing upload route, signing, DNS fallback, note confirmation, old report fields and probe/restore sequence are retained. Records upload begin/cancel/DNS fallback/HTTP result/save failure and restore result. Adds optional `events` journal snapshot and passive `runtime` information. Final send success/failure persists for the *next* upload because a request cannot contain its future response.

Server changes are unnecessary: the existing server accepts JSON with `hardware` or `app`, stores extra fields and permits 256 KiB. This change does not add a new endpoint or change authentication. The original manual FPS probe remains an existing operation; the new collector adds no active probing. Main's native safety gate must remain in control of that original probe.

## Journal API and bounds

```js
const j = journalFor(this) // requires this.dir already set
await j.start(APP_VERSION) // loads snapshots, logs start + boot context, flushes
j.event('fps.apply', {fps:60, target:60, model:'A', ok:true, stage:'apply'})
j.transition('target_fps',30,60,true)
await j.flush()             // explicit transitions/lifecycle, never per frame
const evidence = j.snapshot()
```

`event` returns false for unknown names. Known fields accept typed numbers, booleans and enumerated strings only. Unknown keys, raw errors, tokens, pairing codes, notes, shell commands/results and arbitrary text are discarded before entering memory or disk. Do not pass private values even though the filter drops them.

The event ring holds at most 128 records / 49,152 ASCII bytes. Timestamps/session IDs, sequence, repeat count and dropped count are included. Identical adjacent events within 2 seconds coalesce. Automatic writes debounce 300 ms and have at least 2 seconds between writes; explicit `flush` may bypass that spacing for lifecycle/settings boundaries. There is no idle polling or frame logging. Two atomic slots `events.0.json` and `events.1.json` alternate generations; restart loads the newest valid slot, or the older slot if one is corrupt. Fixed `.new` names bound temporary residue to two files. Files are mode 0600 in the validated private app data path; symlink/directory targets are refused. Each bridge call has a 1.2-second JS wait. Failed persistence marks `write_failed` and increments `write_failures`, without a retry loop. Calls after a failure or explicit flush can retry. A snapshot is detached and re-sanitized.

`start` reads only fixed bounded boot_id/uptime paths. `boot_context` exposes the most recent retained boot and previous differing boot. Retention is bounded: older boot contexts may age out of the ring. Session wall time can move; use sequence + boot ID/uptime rather than assuming timestamps are monotonic. Multiple concurrent JS writers to one directory are not supported; the restore page should report through its existing receipt or use a distinct log, not create a second main journal writer.

## Required integration sites (main owns these files)

1. `tools/assemble.py` and source-concatenating test arrays: insert `journal` before `page`, e.g. `['core','startup','journal','page','actions','network','lifecycle']`. No additional core import is necessary: network opts into the new `collectInfo` fourth argument. Network guards journal calls so legacy arrays still function, but persistent journaling requires this assembly step.
2. `view/lifecycle.js` mounted: immediately after `this._jobs={};this.dir=dataPath();this.initEditor()`, call `await journalFor(this).start(APP_VERSION)`. Starting before native/model operations captures failures that follow. At `this.ready=true`, emit `app.ready` with `{fps:this.fps,target:this.savedFps,persistent:this.persistent,hook:this.hasHook,model:modelClass(this)}`.
3. `onShow`: after visible=true emit `app.show` with fps/target/persistent. `onHide`: capture `pending:!!this.pendingFps` before `cancelPick()`, emit `app.hide` with fps/target/pending, then invoke `journalFor(this).flush()` without waiting in the framework callback. `onUnload`: emit `app.unload` with fps/target before destruction and call flush. Do not attach these calls to monitor/redraw timers.
4. `view/page.js` setting changes: capture the old value immediately before the existing save/application. After `commitModel`'s model save, call `transition('model_mode',oldMode,mode,saved)`. In `setLayoutMode`, capture old layout before applyLayout; retain the save result and call `transition('layout_mode',before,mode,saved)`. In `updateExtreme`, capture previous extreme and log `transition('extreme_mode',before,on,ok)` after the persistence/policy result. In `togglePersist`, log `transition('persistent',previous,next,ok)` plus `startup.change` stage receipt. Flush at the end of these user transitions if durable acknowledgement is desired.
5. `view/actions.js` `apply`: capture old target before `setLevel`; emit `fps.apply` at `apply` with interface ok, then at `persist` with the save result. Call `transition('target_fps',oldTarget,f,saved)` once the current revision settles. If a revision became stale/interrupted, record `{ok:false,stage:'apply'}` rather than claiming the setting was saved.
6. `recoverHold`: emit `restore.begin` after preconditions with fps/model/stage recover; emit `startup.inspect` with `{hook:this.hasHook,enabled:this.persistent,worker:'hold',stage:'receipt',ok:status==='LIVE'}`; record `restore.result` on UNKNOWN/WAIT/failed/recovered paths. In `measure` finally, log `restore.result` with original FPS and confirmed restore boolean. Network already records the manual upload's probe restore result.
7. `view/startup.js` `setStartup`: emit `startup.change` at the existing boundaries (`init`, `install`, `launch`, `hook`, `receipt`) with enabled/model/fps/ok and a fixed reason enum on failure. Keep return/control flow unchanged. Since startup functions lack a page instance, pass an optional journal/sink through callers or capture `j.event` at the page boundary; do not create another writer. Main's hold.sh already emits its own bounded `hold.events`, collected automatically below. No need to duplicate every helper tick in JS.
8. `view/page.js` run catch: emit `app.failure` `{stage:'run',reason:'exception'}`. Never store exception messages/stacks, command text or returned shell output. For reboot/poweroff, flush before issuing the existing command so the last visible transition has a chance to persist. Restorer failure stages can be added using a fixed allowlist rather than raw console output.

The public event names/field allowlists are at the top of journal.js. Stage enum: init/settings/apply/persist/hook/install/launch/receipt/recover/restore/collect/probe/save/send/fallback/response/cleanup/lifecycle/run. Reason enum: timeout/cancelled/interrupted/unavailable/rejected/invalid/io/network/http/exception/unknown. Model enum: A/B/C/auto/unknown (unrecognized display labels are dropped).

## Passive upload evidence

`runtime.schema=1` has `missing`, `failed`, `timeouts` and four independently degraded groups. Total JS budget <=2.5 seconds, per-group <=600/800/600/600 ms. Device commands require `timeout`; if absent they are skipped. Each output is capped at 8,193 bytes and rejected above 8,192. A JS timeout cannot cancel an already-running bridge call; device `timeout` bounds the shell on supporting firmware.

- `state`: boot_id, uptime, screen_on from `/tmp/.screen_state`, selected sleep mode, wake counters/IRQ, suspend success/failure counters, memory/load, miniapp PID/start_ticks/state/RSS/thread count and process count. No command line, environment, MAC/IP, serial or device account data.
- `helpers`: target/model/layout/extreme settings; boot.sh/smooth.sh missing/present/executable; fixed HOLD version marker; hook presence/executable/exact owned-line match count/immutable/append-only/target data partition; lock inode + FLOCK owner PID through `/proc/locks` without acquiring/releasing locks. Hook/script bodies and paths are not returned.
- `helpers.receipts`: hold.status, smooth.state, resume.pending and resume.ok, parsed into numeric/enum fields. Request tickets are discarded. `matches_process` compares PID + start ticks. `boot_verified:false` is explicit because legacy receipts have no boot ID and can be stale across reboot. Lock identity is best-effort: matching inode alone (without device comparison), races and PID namespaces mean it is supporting evidence, not proof of liveness.
- `helper_events`: tails of hold.events.1 and hold.events, max 48 lines/source then 64 retained events total. Accepted format is `epoch start|sleep|wake|resume-gap|desktop|apply-ok|apply-failed|stop none|PID-start_ticks 0|10|20|30|45|48|60`. Invalid lines/private text are dropped; newest file follows rotated file. This survives app restart because hold owns its separate persistent rotation. No boot identifier in its current line format, therefore boot_verified=false.
- `traces`: last 16 KiB from current kernel ring, at most three readable pstore/last_kmsg sources, and two fixed app log sources. Only fixed panic/OOM/segfault/watchdog/suspend/resume/storage/app-failure signature counts leave the device. Previous-boot source availability is explicit; dmesg permission failures are flagged. Zero counts do not prove absence of faults, and app log lines can describe unrelated apps. No raw logs, backtraces, register values, addresses, pairing/tokens or assistance output are uploaded.

Explicit optional `user_note` is retained for backward compatibility and remains user-confirmed. It is excluded from journal/runtime evidence. Existing legacy report fields retain their prior sanitization behavior; no new raw logs or arbitrary private text are introduced by this feature.

## Host validation

Run `node tests/diagnostics.mjs`, `node tests/diagnostics-upload.mjs`, `node tests/report.mjs`, and `git diff --check`.

The first verifies burst coalescing, privacy filtering, restart retention, corrupt-slot fallback, size bounds, failed IO recovery without retries, invalid paths, previous boot context, sleep/helper/lock/receipt evidence, helper event format, cancellation/output caps/timeouts, and executes the actual trace shell against synthetic private input. The second isolates upload behavior from native safety changes and covers DNS fallback, HTTP 429/invalid response, compatible explicit notes/old fields, runtime opt-in, journal snapshot, cancellation and save failure. Report tests retain all original crypto/collector/probe checks, updating only the export list for the new API.

These are host/synthetic tests, not X3S/P5/X7 hardware tests. No production service/device state is changed by them.

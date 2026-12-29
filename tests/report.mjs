// node tests/report.mjs （不依赖 package.json 的模块类型，不执行设备命令）
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash, createHmac } from 'node:crypto'

const bytes = readFileSync(new URL('../src/lib/report.js', import.meta.url))
const mod = await import('data:text/javascript;base64,' + bytes.toString('base64'))
const { sha256, hmacSha256, utf8, toHex, collectInfo, probeFps } = mod
assert.deepEqual(Object.keys(mod), ['audioDiagnosticsCommand','collectAudioInfo','collectEnhancementInfo','collectInfo','collectRuntimeInfo','enhancementDiagnosticsCommand','hmacSha256','parseAudioDiagnostics','parseEnhancementDiagnostics','probeFps','sha256','toHex','utf8'])
for (const message of ['', 'abc', '笔上调度𠮷', 'a'.repeat(55), 'b'.repeat(56), 'c'.repeat(128)]) {
    const fixture = 'fixture'.repeat(12)
    assert.equal(toHex(sha256(utf8(message))), createHash('sha256').update(message).digest('hex'))
    assert.equal(toHex(hmacSha256(utf8(fixture), utf8(message))), createHmac('sha256', fixture).update(message).digest('hex'))
}
console.log('PASS exports, UTF-8, SHA-256, HMAC-SHA256')

const display = 'mode: "280x936": 60 19500\n280x936\n280x936\n480x960\nPRIVATE'
const config = '"width":936\n"height": 280\n"direction":0\n"fps_max":30\nMOUNT=0\nTARGET=60'
const platform = 'OK=1\nrockchip,rk3566\nDBG=1\nFALCON=1\nWL=0\nCPU=0-3\nMAX=1800000\nCUR=800000\nTEMP=46500'
const commands = []
const report = await collectInfo(cmd => {
    commands.push(cmd)
    if (cmd.includes('/dri/0/state')) return display
    if (cmd.includes('cfg.json')) return config
    if (cmd.includes('/cpu/present')) return platform
})
assert.ok(commands.length>=20)
assert.doesNotMatch(commands.slice(0,3).join('\n'), /curl|setRenderConfig|cmdline|\/net\/|\/maps|\/fd\b|\bps\b|\bls\b|dmesg|edid|serial|strings|md5sum|uname|\/model|\bmount\b(?![=])|\brm\b|\btee\b|(^|[^2])>/im)
assert.deepEqual(report.hardware.all_modes, ['280x936', '480x960'])
assert.equal(report.hardware.vrefresh, 60)
assert.equal(report.hardware.pixel_clock_khz, 19500)
assert.equal(report.hardware.resolution, '936x280')
assert.equal(report.hardware.direction, 0)
assert.equal(report.hardware.soc, 'rk3566')
assert.equal(report.engine.debug_socket, true)
assert.equal(report.app.cores, 4)
assert.equal(report.app.cpu_cur_freq, 800000)
assert.deepEqual(report.fps, {cfg_mounted:false, cfg_fps_max:30, recorded_fps:60, user_set_fps:60, from_record:true})
assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
const partial = await collectInfo(cmd => {
    if (cmd === commands[0]) return 'PRIVATE\n999999x3\n480x960'
    if (cmd === commands[1]) return config.replace('TARGET=60', 'TARGET=60PRIVATE')
    throw Error('PRIVATE')
})
assert.equal(partial.hardware.panel_mode, '480x960')
assert.equal(partial.hardware.vrefresh, 0)
assert.equal(partial.fps.user_set_fps, 30)
assert.equal(partial.shell.available, false)
assert.equal(partial.engine.debug_socket, null)
assert.doesNotMatch(JSON.stringify(partial), /PRIVATE/)
const bad = await collectInfo(() => 'OK=1\n' + 'PRIVATE'.repeat(350))
assert.equal(bad.shell.available, false)
console.log('PASS overview and detailed queries, fallbacks, length limit')

// 每个等待压缩成一个事件循环。未返回的读取触发超时分支。
const saved = [globalThis.setTimeout, globalThis.clearTimeout]
const pending = new Set()
const oldNow=Date.now
let now=1000,drift=0
Date.now=()=>now
globalThis.setTimeout = (callback,ms) => {
    const id = setImmediate(() => { pending.delete(id); now+=ms+(ms===1800?drift:0);callback() })
    pending.add(id)
    return id
}
globalThis.clearTimeout = id => { pending.delete(id); clearImmediate(id) }
function stat(ticks, start = 77) {
    return `42 (mini ) app) S 0 0 0 0 0 0 0 0 0 0 ${ticks} 3 0 0 0 0 1 0 ${start}`
}
async function run({ pid = '42', frames = [10, 20, 30, 50], set, drive } = {}) {
    const calls = []
    let index = 0
    const result = await probeFps(cmd => {
        if (cmd === 'pidof miniapp 2>/dev/null' || cmd === 'pgrep miniapp 2>/dev/null') return pid
        calls.push(cmd)
        const frame = frames[index++]
        if (frame instanceof Error) throw frame
        return typeof frame === 'number' ? stat(frame) : frame
    }, fps => { calls.push(fps); return set ? set(fps) : true },
    on => { calls.push(on); return drive ? drive(on) : () => calls.push('stop') })
    assert.equal(pending.size, 0)
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|mini app|\/proc/)
    return { result, calls }
}
try {
    const statCmd = 'cat /proc/42/stat 2>/dev/null'
    const good = await run()
    assert.deepEqual(good.result, {ok:true, ms10:1800,ms60:1800,accepted10:true,accepted60:true,ticks10:10, ticks60:20, ratio:2, effective:true})
    assert.deepEqual(good.calls, [10,true,statCmd,statCmd,'stop',60,true,statCmd,statCmd,'stop'])
    assert.equal((await run({frames:[0,20,20,55]})).result.effective,true,'exact 1.75 accepted');
    assert.equal((await run({frames:[0,20,20,54]})).result.effective,false,'1.70 rejected');
    assert.equal((await run({frames:[0,20,20,55],set:()=>false})).result.effective,false,'rejected API remains reference-only');
    console.log('PASS 1.75 exact boundary, lower ratio rejected, reference-only gate retained');
    drift=900;assert.equal((await run()).result.err,'timing_unstable');drift=0
    const legacy = await run({set: async () => {}, frames:[10,20,30,42]})
    assert.deepEqual(legacy.result, {ok:true, ms10:1800,ms60:1800,accepted10:false,accepted60:false,ticks10:10, ticks60:12, ratio:1.2, effective:false})
    for (const pid of ['', '0', '42 43', '42\n43', '42 PRIVATE', '9000000']) {
        const test = await run({pid})
        assert.equal(test.result.err, 'pid_unavailable')
        assert.deepEqual(test.calls, [])
    }
    for (const set of [() => null, async () => { throw Error('PRIVATE') }]) {
        const test = await run({set})
        assert.equal(test.result.err, 'set_failed')
        assert.deepEqual(test.calls, [10])
    }
    const second = await run({set: fps => fps === 10})
    assert.equal(second.result.ok,true);assert.equal(second.result.referenceOnly,true)
    assert.equal(second.result.effective,false);assert.equal(second.result.ratio,2)
    assert.deepEqual(second.calls,good.calls)
    const both=await run({set:()=>false,frames:[5,105,200,296]})
    assert.equal(both.result.ratio,0.96);assert.equal(both.result.ok,true)
    assert.equal(both.result.effective,false);assert.equal(both.result.accepted10,false)
    assert.equal(both.result.accepted60,false);assert.equal(both.result.referenceOnly,true)
    assert.deepEqual(both.calls,good.calls)
    console.log('PASS both rejected 0.96x, partial 2x reference only, neither counted as supported')
    console.log('PASS ticks, PID validation, callback contract, no implicit restore')
    for (const frames of [[null], [10,10], [10,8], [Error('PRIVATE')], [10,20,stat(30,88)],
        [10,stat(20,88)], [stat('12x')], [stat('9007199254740992')], [new Promise(() => {})]]) {
        const { result, calls } = await run({frames})
        assert.equal(result.ok, false)
        assert.equal(result.err, 'sample_invalid')
        assert.equal(calls.at(-1), 'stop')
        assert.equal(calls.filter(v => v === true).length, calls.filter(v => v === 'stop').length)
    }
    const startFail = await run({drive(on) { if (on) throw Error('PRIVATE') }})
    assert.equal(startFail.result.err, 'drive_failed')
    assert.deepEqual(startFail.calls, [10, true, false])
    const fallback = await run({drive(on) { if (on) return async () => { throw Error('PRIVATE') } }})
    assert.equal(fallback.result.ok, true)
    assert.equal(fallback.calls.filter(v => v === false).length, 2)
    const stuck = () => new Promise(() => {})
    const lateStart = await run({drive: on => on ? stuck() : undefined})
    assert.equal(lateStart.result.err, 'drive_failed')
    assert.deepEqual(lateStart.calls, [10, true, false])
    const lateStop = await run({drive: on => on ? stuck : stuck()})
    assert.equal(lateStop.result.err, 'stop_failed')
    assert.equal(lateStop.calls.at(-1), false)
    const stopFail = await run({drive(on) { if (!on) throw Error('PRIVATE') }})
    assert.equal(stopFail.result.err, 'stop_failed')
    assert.equal(stopFail.calls.includes(60), false)
    console.log('PASS process restart, invalid samples, timeout, driver cleanup, stop failure')
} finally {
    Date.now=oldNow
    globalThis.setTimeout = saved[0]
    globalThis.clearTimeout = saved[1]
}

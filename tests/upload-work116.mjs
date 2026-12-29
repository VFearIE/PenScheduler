import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

// No package.json/module changes, and no execution of report's device code.
const source = await readFile(new URL('../src/lib/upload-work.js', import.meta.url), 'utf8')
const legacySource = (await readFile(new URL('../src/lib/report.js', import.meta.url), 'utf8'))
    .split('// 固定只读查询。')[0]
const load = text => import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'))
const { prepareUploadBytes, sha256Async, hmacSha256Async } = await load(source)
const { utf8, sha256, hmacSha256, toHex } = await load(legacySource)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const mac = (key, bytes) => createHmac('sha256', key).update(bytes).digest('hex')
let checks = 0

async function vector(text, key = 'test fixture key') {
    const bytes = await prepareUploadBytes(text)
    assert.deepEqual(bytes, utf8(text))
    assert.equal(await sha256Async(bytes), digest(bytes))
    assert.equal(await sha256Async(bytes), toHex(sha256(bytes)))
    const expected = mac(utf8(key), bytes)
    assert.equal(await hmacSha256Async(key, text), expected)
    assert.equal(await hmacSha256Async(key, bytes), expected)
    assert.equal(expected, toHex(hmacSha256(utf8(key), bytes)))
    checks++
}

for (const text of ['', 'abc', 'ASCII\0NUL\r\n', '汉字 café € 😀 𐐷',
    '\ud800', '\udbff', '\udc00', '\udfff', '\ud800a', '\ud800\ud800',
    'a'.repeat(4095) + '😀终', 'a'.repeat(4095) + '\ud800',
    'a'.repeat(4095) + '\ud800a', 'a'.repeat(4096) + '\udc00']) await vector(text)
for (const length of [1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 129, 4095, 4096, 4097]) {
    const bytes = randomBytes(length)
    // Include an offset view and deliberately invalid UTF8 bytes without string conversion.
    const backing = new Uint8Array(length + 11)
    backing.set(bytes, 7)
    const view = backing.subarray(7, 7 + length)
    assert.equal(await sha256Async(view), digest(bytes))
    assert.equal(await hmacSha256Async('k'.repeat(length < 130 ? length : 65), view),
        mac(utf8('k'.repeat(length < 130 ? length : 65)), bytes))
    checks++
}
for (const key of ['', 'k'.repeat(63), 'k'.repeat(64), 'k'.repeat(65),
    '密钥😀'.repeat(1000), '\ud800', '\ud800a', '\udfff']) await vector('body\0😀', key)
for (let n = 0; n < 8; n++) {
    const data = randomBytes(140 + n * 13)
    let text = ''
    for (let i = 0; i + 1 < data.length; i += 2) text += String.fromCharCode((data[i] << 8) | data[i + 1])
    await vector(text)
}
const megabyte = randomBytes(1024 * 1024)
assert.equal(await sha256Async(megabyte), digest(megabyte))
assert.equal(await hmacSha256Async('fixture'.repeat(13), megabyte), mac(utf8('fixture'.repeat(13)), megabyte))
assert.equal(await hmacSha256Async('k'.repeat(1024 * 1024), new Uint8Array([0, 255])),
    mac(utf8('k'.repeat(1024 * 1024)), new Uint8Array([0, 255])))
checks += 3

// Metadata only, with per-phase bounds and monotonic counters.
const previous = new Map()
await hmacSha256Async('k'.repeat(65), '汉😀'.repeat(2000), () => true, event => {
    assert.deepEqual(Object.keys(event).sort(), ['phase', 'processed', 'total'])
    assert.equal(typeof event.phase, 'string')
    assert.ok(Number.isInteger(event.processed) && Number.isInteger(event.total))
    assert.ok(event.processed >= 0 && event.processed <= event.total)
    const key = event.phase + ':' + event.total
    const last = previous.get(key)
    if (last !== undefined && event.processed !== 0) assert.ok(event.processed >= last)
    previous.set(key, event.processed)
})

// Timers must run DURING each helper, independent of machine speed.
const body = 'x'.repeat(226 * 1024) + '汉😀'
const heartbeatCounts = {}
async function heartbeat(name, operation) {
    let ticks = 0, done = false
    const timer = setInterval(() => { if (!done) ticks++ }, 0)
    try {
        const result = await operation()
        done = true
        assert.ok(ticks > 10, name + ' must yield >10 timer opportunities, got ' + ticks)
        heartbeatCounts[name] = ticks
        return result
    } finally { done = true; clearInterval(timer) }
}
const prepared = await heartbeat('utf8', () => prepareUploadBytes(body))
await heartbeat('sha256', async () => assert.equal(await sha256Async(prepared), digest(prepared)))
const ts = '1760000000000'
await heartbeat('hmac', async () => assert.equal(await hmacSha256Async('fixture', body + ts),
    mac(utf8('fixture'), utf8(body + ts))))

// Immediate cancellation rejects without progress. Timer cancellation aborts at the
// first yield after the selected chunk; no finished value or continued work escapes.
for (const operation of [
    active => prepareUploadBytes(body, active),
    active => sha256Async(prepared, active),
    active => hmacSha256Async('fixture', body, active)
]) await assert.rejects(operation(() => false), /^Error: cancelled$/)
async function cancelledAt(phase, operation) {
    let active = true, scheduled = false, last = 0, events = 0
    const progress = event => {
        events++
        if (event.phase === phase && event.processed > 0 && !scheduled) {
            scheduled = true
            setTimeout(() => { active = false; last = events }, 0)
        }
    }
    let completed = false
    await assert.rejects(operation(() => active, progress).then(() => { completed = true }), /^Error: cancelled$/)
    assert.ok(scheduled, 'cancel phase was reached: ' + phase)
    assert.equal(completed, false)
    assert.equal(events, last, 'no progress after timer cancellation')
}
for (const phase of ['utf8-size', 'utf8']) {
    await cancelledAt(phase, (active, progress) => prepareUploadBytes(body, active, progress))
}
await cancelledAt('sha256', (active, progress) => sha256Async(prepared, active, progress))
await cancelledAt('hmac-key', (active, progress) => hmacSha256Async('k'.repeat(8192), prepared, active, progress))
for (const phase of ['hmac-inner', 'hmac-outer']) {
    await cancelledAt(phase, (active, progress) => hmacSha256Async('fixture', prepared, active, progress))
}
await assert.rejects(prepareUploadBytes('abc', () => true, () => { throw new Error('progress fixture') }), /progress fixture/)
await assert.rejects(prepareUploadBytes(123), TypeError)
await assert.rejects(sha256Async('abc'), TypeError)
await assert.rejects(hmacSha256Async('key', [1, 2, 3]), TypeError)
assert.ok(Buffer.byteLength(source) <= 9 * 1024, 'helper stays within 9 KiB')
console.log(JSON.stringify({ ok: true, vectorGroups: checks, heartbeatCounts,
    cancellationPhases: ['utf8-size', 'utf8', 'sha256', 'hmac-key', 'hmac-inner', 'hmac-outer'] }))

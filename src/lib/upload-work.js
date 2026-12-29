// Upload-only helpers for QuickJS: legacy report.js encoding, standard SHA256/HMAC.
// Progress contains counters only; caller owns immutable input until settlement.
const CHUNK = 4096
const ALWAYS = () => true
const K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])
function check(active) { if (!active()) throw new Error('cancelled') }
async function pause(active, progress, phase, processed, total) {
    check(active)
    if (progress) progress({ phase, processed, total })
    check(active)
    await new Promise(resolve => setTimeout(resolve, 0))
    check(active)
}
function bytesOnly(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new TypeError('expected Uint8Array')
}

// Returns legacy utf8(body) bytes, including its historical malformed-surrogate behavior.
// Two bounded passes avoid Array<number> and oversized UTF8 allocation.
export async function prepareUploadBytes(body, active = ALWAYS, onProgress) {
    check(active)
    if (typeof body !== 'string') throw new TypeError('expected string')
    let length = 0, i = 0
    await pause(active, onProgress, 'utf8-size', 0, body.length)
    while (i < body.length) {
        check(active)
        const end = Math.min(i + CHUNK, body.length)
        while (i < end) {
            const c = body.charCodeAt(i++)
            if (c < 0x80) length++
            else if (c < 0x800) length += 2
            else if (c >= 0xd800 && c <= 0xdbff) { length += 4; i++ }
            else length += 3
        }
        await pause(active, onProgress, 'utf8-size', Math.min(i, body.length), body.length)
    }
    check(active)
    const out = new Uint8Array(length)
    let offset = 0
    i = 0
    await pause(active, onProgress, 'utf8', 0, body.length)
    while (i < body.length) {
        check(active)
        const end = Math.min(i + CHUNK, body.length)
        while (i < end) {
            const c = body.charCodeAt(i++)
            if (c < 0x80) out[offset++] = c
            else if (c < 0x800) {
                out[offset++] = 0xc0 | (c >> 6)
                out[offset++] = 0x80 | (c & 0x3f)
            } else if (c >= 0xd800 && c <= 0xdbff) {
                const c2 = body.charCodeAt(i++)
                const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00)
                out[offset++] = 0xf0 | (cp >> 18)
                out[offset++] = 0x80 | ((cp >> 12) & 0x3f)
                out[offset++] = 0x80 | ((cp >> 6) & 0x3f)
                out[offset++] = 0x80 | (cp & 0x3f)
            } else {
                out[offset++] = 0xe0 | (c >> 12)
                out[offset++] = 0x80 | ((c >> 6) & 0x3f)
                out[offset++] = 0x80 | (c & 0x3f)
            }
        }
        await pause(active, onProgress, 'utf8', Math.min(i, body.length), body.length)
    }
    check(active)
    return out
}
function rotr(x, n) { return (x >>> n) | (x << (32 - n)) }
class Hash {
    constructor() {
        this.h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
        this.w = new Int32Array(64)
        this.tail = new Uint8Array(64)
        this.used = 0
        this.length = 0
    }
    block(bytes, off) {
        const w = this.w, state = this.h
        for (let i = 0; i < 16; i++) {
            const p = off + i * 4
            w[i] = (bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]
        }
        for (let i = 16; i < 64; i++) {
            const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
            const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
        }
        let a = state[0], b = state[1], c = state[2], d = state[3]
        let e = state[4], f = state[5], g = state[6], h = state[7]
        for (let i = 0; i < 64; i++) {
            const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
            const ch = (e & f) ^ (~e & g)
            const t1 = (h + s1 + ch + K[i] + w[i]) | 0
            const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
            const maj = (a & b) ^ (a & c) ^ (b & c)
            const t2 = (s0 + maj) | 0
            h = g; g = f; f = e; e = (d + t1) | 0
            d = c; c = b; b = a; a = (t1 + t2) | 0
        }
        state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0
        state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0
        state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0
        state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0
    }
    update(bytes, start, end) {
        this.length += end - start
        let i = start
        if (this.used) {
            while (i < end && this.used < 64) this.tail[this.used++] = bytes[i++]
            if (this.used === 64) { this.block(this.tail, 0); this.used = 0 }
        }
        while (i + 64 <= end) { this.block(bytes, i); i += 64 }
        while (i < end) this.tail[this.used++] = bytes[i++]
    }
    finish() {
        const pad = new Uint8Array(this.used < 56 ? 64 : 128)
        pad.set(this.tail.subarray(0, this.used))
        pad[this.used] = 0x80
        const dv = new DataView(pad.buffer)
        const bits = this.length * 8
        dv.setUint32(pad.length - 8, Math.floor(bits / 4294967296))
        dv.setUint32(pad.length - 4, bits >>> 0)
        this.block(pad, 0)
        if (pad.length === 128) this.block(pad, 64)
        const out = new Uint8Array(32), view = new DataView(out.buffer)
        for (let i = 0; i < 8; i++) view.setInt32(i * 4, this.h[i])
        return out
    }
}
async function feed(hash, bytes, active, progress, phase) {
    await pause(active, progress, phase, 0, bytes.length)
    for (let i = 0; i < bytes.length; i += CHUNK) {
        check(active)
        const end = Math.min(i + CHUNK, bytes.length)
        hash.update(bytes, i, end)
        await pause(active, progress, phase, end, bytes.length)
    }
    check(active)
    return hash.finish()
}
function hex(bytes) {
    let result = ''
    for (let i = 0; i < bytes.length; i++) result += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16)
    return result
}
// bytes may be a subarray; returns lowercase hex, never raw digest bytes.
export async function sha256Async(bytes, active = ALWAYS, onProgress) {
    check(active)
    bytesOnly(bytes)
    return hex(await feed(new Hash(), bytes, active, onProgress, 'sha256'))
}
// Sign EXACT raw body + timestamp, not JSON reserialization or the body digest.
// String inputs use report.js UTF8 semantics; prepared Uint8Array is also accepted.
export async function hmacSha256Async(keyString, bytesOrString, active = ALWAYS, onProgress) {
    check(active)
    let key = await prepareUploadBytes(keyString, active, onProgress)
    if (key.length > 64) key = await feed(new Hash(), key, active, onProgress, 'hmac-key')
    const message = typeof bytesOrString === 'string'
        ? await prepareUploadBytes(bytesOrString, active, onProgress) : bytesOrString
    check(active)
    bytesOnly(message)
    const inner = new Hash(), outer = new Hash()
    const ipad = new Uint8Array(64), opad = new Uint8Array(64)
    for (let i = 0; i < 64; i++) {
        const k = i < key.length ? key[i] : 0
        ipad[i] = k ^ 0x36; opad[i] = k ^ 0x5c
    }
    inner.update(ipad, 0, 64)
    outer.update(opad, 0, 64)
    const digest = await feed(inner, message, active, onProgress, 'hmac-inner')
    return hex(await feed(outer, digest, active, onProgress, 'hmac-outer'))
}

import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const read = p => fs.readFileSync(p, 'utf8')
const src = ['core', 'journal', 'startup', 'speaker', 'awake', 'pen-tip', 'reset', 'desktop', 'page', 'actions', 'network', 'lifecycle']
  .map(n => read(`view/${n}.js`))
  .join('\n')
  .replace(/^import .+$/gm, '')
  .replace('export default', 'this.page=')
  .replace('/*HOLD_SOURCE*/null', JSON.stringify(read('view/hold.sh')))
  .replace('__VERSION__', '1.0.9')

async function testX6ProFallback() {
  let probeOk=true, liveFps = 30
  let dbgCalls = 0
  let nativeCalls = 0
  let syncedFps = 0
  let cleared = false
  let bootInstalled = false
  const cmds = []

  const shMock = async cmd => {
    const bounded=cmd.match(/^timeout -k 1 \d+ sh -c '([\s\S]*)'$/)
    if(bounded)cmd=bounded[1].split("'\\''").join("'")
    cmds.push(cmd)
    if(cmd.startsWith('hook=\n'))return '/userdisk/skip_re/skip_login.sh\n'+(bootInstalled?'1/1\non':'0/0\noff')
    if(cmd.includes('RESET_CLEAR'))return 'RESET_CLEAR'
    if(cmd.includes('MODULE=verified'))return 'FALCON=e0f4427dcb628ff5b775b30e9edfda91\nMODULE=verified'
    if(cmd.includes('echo MOUNTED'))return syncedFps ? 'MOUNTED' : ''
    if (cmd.includes('chmod 700') && cmd.includes('HOLD108')) { bootInstalled = true; return 'READY' }
    if (cmd.includes('/setRenderConfig')) {
      dbgCalls++
      return 'The server has no handler to the request.'
    }
    if(cmd.includes('mount --bind')){syncedFps=Number(cmd.match(/"fps_max":(\d+)/)[1]);return 'OK'}
    if(cmd.includes('rewrite(){'))return 'OK'
    if(cmd.includes('echo permission'))return bootInstalled?'1/1\non':'0/0\noff'
    if (!cmd.includes('HOLD108') && cmd.includes('umount ')) {
      cleared = true
      return 'DONE'
    }
    if (cmd.includes('setsid /bin/sh') && cmd.includes('confirmed(){')) return 'STARTED'
    if (/rm -f pen-tip-boot\.sh && echo REMOVED$/.test(cmd)) return 'REMOVED'
    if (cmd.includes('command -v flock')) return 'TOOLS'
    if (cmd.includes('boot.sh.disabled') && cmd.endsWith('echo OFF')) { bootInstalled = false; return 'OFF' }
    if (cmd.includes('printf %s')) return 'SAVED'
    if (cmd.includes('head -n 2')) return '#!/bin/sh\n# HOLD108'
    if (cmd.includes('if [ -f "$p" ]')) return '/userdisk/skip_re/skip_login.sh'
    if (cmd.includes('if [ -L "$h" ]')) return '0/0\n' + (bootInstalled ? 'on' : 'off')
    if (cmd.includes('cat /etc/miniapp/resources/cfg.json')) return '{"screen":{"width":960,"height":266,"direction":270}}'
    if (cmd.includes('head -1 /sys/class/drm')) return '480x960'
    if (cmd.includes('get_pcba_version')) return 'RK3562_Melon_V0'
    return ''
  }

  const env = {
    statusSpeakerOffImg:'',statusSpeakerOnImg:'',statusSleepOffImg:'',statusSleepOnImg:'',statusTipOffImg:'',statusTipOnImg:'',
    setTimeout, clearTimeout, setInterval, clearInterval, console,
    aboutIconImg:'',speakerMutedImg:'',speakerOpenImg:'',sleepSunOnImg:'',sleepSunOffImg:'',enhancementChevronImg:'',penTipOnImg:'',penTipOffImg:'', UPLOAD_SECRET: 'test',
    utf8: String, toHex: String, hmacSha256: () => '',
    collectInfo: async () => ({ app: {}, fps: {}, engine: {}, hardware: { board: 'RK3562_Melon_V0' } }),
    probeFps: async (sh, set) => {
      assert.equal(await set(10), true)
      assert.equal(await set(60), true)
      return { ok: true, effective: true, ticks10: 80, ticks60: 320, ratio: 4, accepted10: true, accepted60: true }
    },
    $dataDir: '/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data',
    require: name => {
      if (name === 'bridge') return { Shell: { execAsync: async cmd => ({ output: await shMock(cmd) }) } }
      if (name === 'fpsctl_rates117') {
        return {
          probe: () => JSON.stringify({ ok: probeOk, fps: liveFps, intervalMs: Math.round(1000 / liveFps) }),
          setFps: f => {
            nativeCalls++
            liveFps = f
            return JSON.stringify({ ok: true, fps: f, intervalMs: Math.round(1000 / f) })
          }
        }
      }
      throw Error('unknown module: ' + name)
    }
  }

  vm.runInNewContext(src + '\nthis.setLevel=setLevel;this.setStartup=setStartup', env)
  const p = Object.assign(env.page.data(), env.page.methods)
  for (const [k, get] of Object.entries(env.page.computed)) Object.defineProperty(p, k, { get })
  try {
    await env.page.mounted.call(p)
    assert.equal(p.sw, 960)
    assert.equal(p.sh, 266)
    assert.equal(p.isPortraitV, false)
    assert.equal(p.fps, 30)
    assert.equal(p.autoClass,"B");p.dismiss();p.finishStartupScreen()

    // B uses fpsctl directly
    await p.pickFps(60)
    assert.equal(dbgCalls, 0)
    assert.equal(nativeCalls, 1, JSON.stringify({modal:p.modal,title:p.title,message:p.message,startupScreen:p.startupScreen,ready:p.ready,busy:p.busy,autoClass:p.autoClass,modelMode:p.modelMode,commands:cmds.slice(-5)}))
    assert.equal(liveFps, 60)
    assert.equal(p.fps, 60)

    // Subsequent probeFps uses fpsctl directly without hitting /setRenderConfig again
    await p.doCheckFpsCapability()
    assert.equal(dbgCalls, 0)
    assert.equal(nativeCalls, 4) // 10, 60, restore 60
    assert.equal(p.checkState, 'yes')
    assert.equal(liveFps, 60)
    p.dismiss()

    // Enabling hold syncs cfg.json bind-mount
    await p.togglePersist()
    assert.equal(p.persistent, true, 'persist failed: ' + p.modal + ' ' + p.title + ' ' + p.message)
    assert.equal(syncedFps, 60)

    // Changing FPS while hold is active re-syncs cfg.json
    const pick50 = await p.pickFps(50)
    assert.equal(pick50, true, 'pick50 failed: modal=' + p.modal + ' busy=' + p.busy)
    assert.equal(liveFps, 50)
    assert.equal(syncedFps, 50)

    // Disabling hold unmounts cfg.json
    assert.equal(await env.setStartup(p.dir, false, 50, "B"), true)
    assert.equal(cleared, true)
    assert.equal(bootInstalled, false)
    for (const legacy of [45, 48]) {
      assert.equal(await env.setLevel(legacy, 'B'), true, 'historical native FPS must remain restorable')
      assert.equal(liveFps, legacy)
    }

    probeOk=false
    const before=nativeCalls
    assert.equal(await env.setLevel(40,'C'),false)
    assert.equal(nativeCalls,before)
    assert.equal(dbgCalls,0)
    console.log('PASS X6 Pro direct fpsctl, cfg bind-mount sync and cleanup, C probe rejection')
  } finally {
    p.onUnload()
  }
}

testX6ProFallback().catch(e => { console.error(e); process.exitCode = 1 })

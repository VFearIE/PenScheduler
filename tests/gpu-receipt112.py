#!/usr/bin/env python3
"""Local GPU ownership regression; every sysfs/proc path is a temporary file.
Run from repository root: python3 tests/gpu-receipt112.py
"""
from pathlib import Path
import fcntl
import os
import subprocess
import tempfile
import time

SOURCE = Path('view/smooth.sh').read_text()
BOOT = '11111111-1111-1111-1111-111111111111'
OTHER_BOOT = '22222222-2222-2222-2222-222222222222'


def details(process):
    rc = process.poll()
    try:
        stdout, stderr = process.communicate(timeout=.2)
    except subprocess.TimeoutExpired as error:
        stdout, stderr = error.output or b'', error.stderr or b''
    return f'rc={rc}, stdout={stdout!r}, stderr={stderr!r}'


def eventually(check, message, process=None):
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        if check():
            return
        time.sleep(.02)
    diagnostic = f'; {details(process)}' if process is not None else ''
    raise AssertionError(message + diagnostic)


with tempfile.TemporaryDirectory(prefix='ps112-gpu-receipt-') as tmp:
    root = Path(tmp)
    gpu = root/'sys/class/devfreq/test.gpu'
    baseline = root/'gpu.baseline'
    floor = gpu/'min_freq'

    def put(name, value):
        path = root/name
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix('.tmp')
        temp.write_text(str(value)+'\n')
        temp.replace(path)

    put('sys/class/devfreq/test.gpu/min_freq', 200000000)
    put('sys/class/devfreq/test.gpu/max_freq', 600000000)
    put('sys/class/devfreq/test.gpu/available_frequencies', '200000000 400000000 600000000')
    put('sys/class/thermal/thermal_zone0/type', 'soc-thermal')
    put('sys/class/thermal/thermal_zone0/temp', 35000)
    put('proc/sys/kernel/random/boot_id', BOOT)
    put('proc/321/stat', '321 (miniapp) S '+'0 '*18+'88 0')
    put('screen', 'screen_on=1')
    put('gpu_session', '321-88 C')
    put('target_fps', 60)
    put('model_mode', 'auto')
    put('extreme_mode', 0)
    put('get_pcba_version', '#!/bin/sh\necho Almond_V0')
    put('md5sum', '#!/bin/sh\necho 1605307879cae1d5038e9289e3231302')
    # Record the value at persistence barriers. Failure injection proves that
    # a receipt that cannot be committed never permits a new GPU write.
    put('sync', f'''#!/bin/sh
if [ -e '{root}/fail-sync' ]; then exit 1; fi
if [ -e '{root}/slow-init' ]; then /bin/sleep .15; fi
printf '%s %s\\n' "$2" "$(cat '{floor}')" >> '{root}/barriers'
if [ -e '{root}/crash-floor' ] && [ "$2" = . ]; then
    read -r b n o w < '{baseline}'
    read -r crash < '{root}/crash-floor'
    if [ "$w" = "$crash" ]; then
        # Stop the waiting shell before killing it: it cannot race ahead from
        # this committed receipt to the subsequent GPU floor write.
        kill -STOP "$PPID"
        kill -KILL "$PPID"
    fi
fi
exit 0''')
    # Keep a real inherited fd7 alive after SIGKILL, until explicitly released.
    put('sleep', f"""#!/bin/sh
if [ -e '{root}/hold-child' ]; then
    echo ready > '{root}/child-ready'
    while [ -e '{root}/hold-child' ]; do /bin/sleep .02; done
    exit 0
fi
exec /bin/sleep "$@"
""")
    for command in ('get_pcba_version', 'md5sum', 'sync', 'sleep'):
        (root/command).chmod(0o700)
    script = SOURCE.replace('__DIR__', tmp).replace('/sys/class/', tmp+'/sys/class/').replace('/proc/', tmp+'/proc/').replace('/tmp/.screen_state', tmp+'/screen').replace('sleep 1', 'sleep 0.05')
    put('smooth.sh', script)
    env = dict(os.environ, PATH=tmp+':'+os.environ['PATH'])
    processes = []

    def run(fresh_state=False):
        if fresh_state:
            (root/'smooth.state').unlink(missing_ok=True)
        process = subprocess.Popen(['sh', str(root/'smooth.sh')], cwd=tmp, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        processes.append(process)
        return process

    def lock_free():
        with (root/'smooth.lock').open('a') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            return True  # Closing this independent descriptor releases the probe.

    def finish(process, success=True, timeout=2, unlocked=True):
        try:
            rc = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            raise AssertionError(f'process did not exit; {details(process)}')
        if unlocked:
            eventually(lock_free, 'inherited service lock did not drain', process)
        assert (rc == 0) == success, details(process)
        return rc

    def ready(process):
        eventually(lambda: (root/'smooth.state').exists(),
                   'holder did not publish fresh state', process)
        assert process.poll() is None, details(process)

    def receipt(original=200000000, owned=600000000, boot=BOOT, node=None):
        return f'{boot} {node or gpu} {original} {owned}\n'

    def exact_floor(value):
        return floor.read_text().strip() == str(value)

    try:
        # Real host SIGKILL: no EXIT restoration, next process must inherit 200.
        put('hold-child', 1)
        process = run(fresh_state=True)
        ready(process)
        assert exact_floor(600000000) and baseline.read_text() == receipt(), details(process)
        eventually(lambda: (root/'child-ready').exists(), 'sleep child did not inherit lock', process)
        process.kill()
        finish(process, success=False, unlocked=False)
        assert not lock_free(), 'SIGKILL unexpectedly released the child-held fd7'
        # A losing restart exits successfully; this is lock exclusion, not rebasing.
        contender = run()
        finish(contender, unlocked=False)
        assert exact_floor(600000000) and baseline.read_text() == receipt(), details(contender)
        (root/'hold-child').unlink()
        eventually(lock_free, 'SIGKILL descendants retained fd7', process)
        process = run(fresh_state=True)
        ready(process)
        assert process.poll() is None and baseline.read_text() == receipt(), details(process)
        process.terminate()
        finish(process)
        assert exact_floor(200000000) and baseline.read_text() == receipt(owned=0)

        # Crash after committing 400 intent while switching from owned 600.
        put('target_fps', 60)
        process = run(fresh_state=True)
        ready(process)
        assert exact_floor(600000000), details(process)
        put('crash-floor', 400000000)
        put('target_fps', 48)
        finish(process, success=False)
        assert exact_floor(200000000), details(process)
        assert baseline.read_text() == receipt(owned=400000000)
        (root/'crash-floor').unlink()
        put('target_fps', 30)
        finish(run())
        assert exact_floor(200000000) and baseline.read_text() == receipt(owned=0)

        # Crash receipt plus a newly disabled policy must restore, not inherit 600.
        baseline.write_text(receipt())
        put('sys/class/devfreq/test.gpu/min_freq', 600000000)
        put('target_fps', 30)
        finish(run())
        assert exact_floor(200000000) and baseline.read_text() == receipt(owned=0)

        # Write-ahead intent committed just before a crash: min still original.
        baseline.write_text(receipt())
        finish(run())
        assert exact_floor(200000000) and baseline.read_text() == receipt(owned=0)

        # A restored value written just before receipt commit is also safe.
        baseline.write_text(receipt())
        put('target_fps', 60)
        process = run(fresh_state=True)
        ready(process)
        assert exact_floor(600000000), details(process)
        put('sys/class/devfreq/test.gpu/min_freq', 300000000)
        finish(process, success=False)
        assert exact_floor(300000000) and baseline.read_text() == receipt()
        old = baseline.read_bytes()
        finish(run(), success=False)
        assert exact_floor(300000000) and baseline.read_bytes() == old, 'conflict destroyed baseline'

        # Reject corrupt, unknown, extra-line, foreign-node and impossible receipts.
        cases = [
            '', 'broken\n', receipt()+'unexpected\n', receipt().rstrip()+' extra\n',
            receipt(node='/sys/class/devfreq/other.gpu'),
            receipt(boot='not-a-boot'), receipt(original='oops'),
            receipt(owned='-1'), receipt(original=600000000, owned=200000000),
            receipt(original='0200000000'), receipt(owned='99999999999999999999'),
        ]
        for bad in cases:
            baseline.write_text(bad)
            put('sys/class/devfreq/test.gpu/min_freq', 200000000)
            finish(run(), success=False)
            assert baseline.read_text() == bad and exact_floor(200000000), repr(bad)

        # An ended same-boot receipt cannot silently claim a third-party floor.
        baseline.write_text(receipt(owned=0))
        put('sys/class/devfreq/test.gpu/min_freq', 300000000)
        finish(run(), success=False)
        assert exact_floor(300000000) and baseline.read_text() == receipt(owned=0)

        # Previous boot's valid receipt is historical, never restore its floor.
        baseline.write_text(receipt(boot=OTHER_BOOT))
        put('target_fps', 30)
        finish(run())
        assert exact_floor(300000000) and baseline.read_text() == receipt(original=300000000, owned=0)

        # Both fresh and existing ownership paths fail closed on sync failure.
        baseline.unlink()
        put('sys/class/devfreq/test.gpu/min_freq', 200000000)
        put('target_fps', 60)
        put('fail-sync', 1)
        finish(run(), success=False)
        assert exact_floor(200000000) and not baseline.exists()
        baseline.write_text(receipt())
        put('sys/class/devfreq/test.gpu/min_freq', 600000000)
        finish(run(), success=False)
        assert exact_floor(600000000) and baseline.read_text() == receipt()
        (root/'fail-sync').unlink()

        # Stop during an intentionally slow initial receipt rewrite. The
        # existing 600 floor is not proof that this process is ready.
        baseline.write_text(receipt())
        put('slow-init', 1)
        before = len((root/'barriers').read_text().splitlines())
        process = run()
        eventually(lambda: len((root/'barriers').read_text().splitlines()) > before,
                   'initial persistence barrier not reached')
        process.terminate()
        finish(process, timeout=3)
        assert exact_floor(200000000) and baseline.read_text() == receipt(owned=0)
        (root/'slow-init').unlink()

        # A second process cannot overwrite a fully initialized owner's receipt.
        baseline.write_text(receipt())
        put('sys/class/devfreq/test.gpu/min_freq', 600000000)
        (root/'smooth.state').unlink(missing_ok=True)
        process = run(fresh_state=True)
        ready(process)
        assert process.poll() is None and exact_floor(600000000)
        contender = run()
        finish(contender, unlocked=False)
        assert baseline.read_text() == receipt(), details(contender)
        process.terminate()
        finish(process)
        assert exact_floor(200000000) and baseline.read_text() == receipt(owned=0)

        barriers = (root/'barriers').read_text().splitlines()
        assert any(line.endswith('200000000') for line in barriers)
    finally:
        (root/'hold-child').unlink(missing_ok=True)
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=3)
            if process.stdout: process.stdout.close()
            if process.stderr: process.stderr.close()
    print('PASS GPU receipt: real host crash/restart, same boot original retained, disabled-policy recovery, write-ahead windows, foreign owner preserved/nonzero, corrupt/conflicting refusal, old boot isolation, persistence failures and lock exclusion; no device operations')

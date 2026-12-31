#!/usr/bin/env python3
"""No device calls: production recorder header, fixture ALSA/proc, real bounded files."""
from pathlib import Path
import fcntl, json, os, shutil, stat, subprocess, tempfile, time
ROOT = Path(__file__).resolve().parents[1]
BASE = Path('/tmp/ps-speaker-recorder-test')
assert os.geteuid() == 0, 'root ownership validation requires isolated root host'
assert not BASE.exists() and not BASE.is_symlink(), 'test prefix already occupied'
BASE.mkdir(mode=0o700)
D = BASE/'data/audio-diagnostics'
(D.parent).mkdir(mode=0o700)
ENV = dict(os.environ, PS_SPEAKER_DIAG_DIR=str(D))
BOOT1 = '11111111-1111-1111-1111-111111111111'
BOOT2 = '22222222-2222-2222-2222-222222222222'
try:
    binary = BASE/'recorder'
    subprocess.run(['gcc','-std=gnu11','-Wall','-Wextra','-Werror',str(ROOT/'tests/speaker-recorder.c'),'-o',str(binary)], check=True)
    (BASE/'boot').write_text(BOOT1+'\n')
    # Player test seams prevent any reads of real production player logs/proc.
    (BASE/'playerlogs').mkdir(mode=0o700)
    (BASE/'playerlogs/SoundPlayer.log').write_text('Audio open error ret=-16 errno=16 Device or resource busy\n')
    pcm = BASE/'proc/card0/pcm0p/sub0'
    pcm.mkdir(parents=True)
    (pcm/'info').write_text('card: 0\ndevice: 0\nsubdevice: 0\nstream: PLAYBACK\nname: PRIVATE-NAME\nserial: PRIVATE-SERIAL\n')
    (pcm/'status').write_text('state: RUNNING\nowner_pid: 5678\nhw_ptr: 44\n')
    def run(event, count=1, env=ENV):
        return subprocess.run([str(binary),event,str(count)],env=env,capture_output=True,check=True)
    def snap(name='latest.json'):
        return json.loads((D/name).read_text())
    def reset():
        if D.is_symlink(): D.unlink()
        elif D.exists(): shutil.rmtree(D)
        D.mkdir(mode=0o700)
    empty = dict(ENV); empty.pop('PS_SPEAKER_DIAG_DIR')
    run('health',env=empty); assert not D.exists(), 'unset env must be inert'
    bad = dict(ENV, PS_SPEAKER_DIAG_DIR=str(D)+'/../audio-diagnostics')
    assert run('health',env=bad).stderr and not D.exists()
    first = run('hold-acquired'); assert not first.stderr, first.stderr.decode()
    enabled = (D/'enabled.json').read_bytes(); active = (D/'active.json').read_bytes()
    s = snap()
    assert s['selected']['card'] == 0 and s['selected']['control']['value'] == 0
    assert s['selected']['control']['locked'] and s['selected']['control']['ours']
    assert s['selected']['control']['owner_pid'] == 1122
    assert len(s['cards']) == 8
    assert {c['name'] for c in s['cards'][0]['controls']} >= {'Playback Path','SpeakerSwitch','HeadphoneSwitch'}
    assert s['pcm'][0]['status']['state'] == 'RUNNING'
    assert s['pcm'][0]['info']['stream'] == 'PLAYBACK'
    assert 'PRIVATE' not in (D/'latest.json').read_text()
    assert s['boot_id'] == BOOT1 and s['pid_start'] > 0 and s['source_errno'] == 16
    run('drift'); fault = (D/'fault.json').read_bytes()
    (pcm/'status').write_text('closed\n')
    run('health'); run('restore'); run('exit')
    assert (D/'fault.json').read_bytes() == fault
    assert (D/'enabled.json').read_bytes() == enabled
    assert (D/'active.json').read_bytes() != active # drift saw RUNNING, then froze
    active = (D/'active.json').read_bytes(); run('health'); assert (D/'active.json').read_bytes() == active
    (BASE/'boot').write_text(BOOT2+'\n'); run('health')
    assert snap()['boot_id'] == BOOT2 and (D/'enabled.json').read_bytes() == enabled
    run('health',350)
    rows=[]
    for name in ['events.1.jsonl','events.0.jsonl']:
        f=D/name; assert f.stat().st_size <= 65536
        rows += [json.loads(line) for line in f.read_text().splitlines()]
    assert len(rows) >= 128 and max(len(json.dumps(row)) for row in rows) < 2048
    assert any(row['sequence'] > 1 for row in rows)
    for f in D.iterdir():
        assert f.is_file() and not f.is_symlink() and f.stat().st_nlink == 1
        assert stat.S_IMODE(f.stat().st_mode) == 0o600
        if not f.name.startswith('events.'): assert f.stat().st_size <= 32768
    # Concurrent processes never interleave JSON; busy lock returns immediately.
    ps=[subprocess.Popen([str(binary),'health','10'],env=ENV,stdout=subprocess.PIPE,stderr=subprocess.PIPE) for _ in range(6)]
    for p in ps: assert p.wait(timeout=10) == 0
    for name in ['events.0.jsonl','events.1.jsonl']:
        for line in (D/name).read_text().splitlines(): json.loads(line)
    with (D/'recorder.lock').open('r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        before=(D/'events.0.jsonl').read_bytes(); start=time.monotonic(); run('health')
        assert time.monotonic()-start < 1 and (D/'events.0.jsonl').read_bytes() == before
    # Capture-only RUNNING must not replace last observed playback evidence.
    capture = BASE/'proc/card0/pcm1c/sub0'; capture.mkdir(parents=True)
    (capture/'info').write_text('stream: CAPTURE\n')
    (capture/'status').write_text('state: RUNNING\n')
    run('health'); assert (D/'active.json').read_bytes() == active
    before=(D/'events.0.jsonl').read_bytes()
    assert run('full').stderr; assert (D/'events.0.jsonl').read_bytes() == before
    assert run('partial').stderr; assert (D/'events.0.jsonl').read_bytes() == before
    with (D/'events.0.jsonl').open('ab') as f: f.write(b'{"powercut":')
    run('health')
    for line in (D/'events.0.jsonl').read_text().splitlines(): json.loads(line)
    assert (D/'events.0.jsonl').read_bytes().startswith(before)
    # Every write target rejects links, nonregular objects and oversized files.
    victim=BASE/'victim'; victim.write_bytes(b'UNTOUCHED'); victim.chmod(0o600)
    names=['recorder.lock','events.0.jsonl','events.1.jsonl','latest.json','latest.next','fault.json','fault.next','enabled.json','enabled.next','active.json','active.next','player-fault.json','player-fault.next']
    for name in names:
        event='drift' if name.startswith('fault') else 'hold-acquired'
        for kind in ['symlink','hardlink','directory','fifo','mode','oversize']:
            reset(); target=D/name
            if kind=='symlink': target.symlink_to(victim)
            elif kind=='hardlink': os.link(victim,target)
            elif kind=='directory': target.mkdir(mode=0o700)
            elif kind=='fifo': os.mkfifo(target,0o600)
            elif kind=='mode': target.write_text('unsafe'); target.chmod(0o644)
            else:
                with target.open('wb') as f: f.truncate(65537 if name.startswith('events.') else 32769)
                target.chmod(0o600)
            # active publishes only when the PCM fixture is RUNNING.
            (pcm/'status').write_text('state: RUNNING\n')
            assert run(event).stderr, (name,kind)
            assert victim.read_bytes() == b'UNTOUCHED'
            if kind=='hardlink': assert victim.stat().st_nlink == 2
    reset(); D.chmod(0o755); assert run('health').stderr
    D.chmod(0o700); D.parent.chmod(0o777); assert run('health').stderr; D.parent.chmod(0o700)
    shutil.rmtree(D); D.symlink_to(BASE/'victim',target_is_directory=True); assert run('health').stderr; D.unlink()
    original=D.parent; original.rename(BASE/'real-data'); original.symlink_to(BASE/'real-data',target_is_directory=True)
    assert run('health').stderr; original.unlink(); (BASE/'real-data').rename(original)
    print('PASS recorder: real production header; compact rotation >=128 rows; snapshots enabled/active/fault; reboot correlation; errno preservation; concurrent nonblocking lock; ENOSPC/partial rollback; all targets symlink/hardlink/FIFO/mode/size rejection; protected parents; no audio writes')
finally:
    if BASE.is_dir() and not BASE.is_symlink(): shutil.rmtree(BASE)

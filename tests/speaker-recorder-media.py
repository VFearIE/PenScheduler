#!/usr/bin/env python3
"""Bounded/redacted vendor diagnostics, actual recorder I/O, no device/audio."""
from pathlib import Path
import json, os, shutil, subprocess
ROOT=Path(__file__).resolve().parents[1]
BASE=Path('/tmp/ps-speaker-recorder-test')
assert os.geteuid()==0
assert not BASE.exists() and not BASE.is_symlink()
BASE.mkdir(mode=0o700)
D=BASE/'data/audio-diagnostics'; D.parent.mkdir(mode=0o700)
L=BASE/'playerlogs'; L.mkdir(mode=0o700)
P=BASE/'playerproc'; P.mkdir(mode=0o700)
ENV=dict(os.environ,PS_SPEAKER_DIAG_DIR=str(D))
try:
    binary=BASE/'media-recorder'
    subprocess.run(['gcc','-std=gnu11','-Wall','-Wextra','-Werror',str(ROOT/'tests/speaker-recorder-media.c'),'-o',str(binary)],check=True)
    (BASE/'boot').write_text('11111111-1111-1111-1111-111111111111\n')
    def run(event='health'):
        result=subprocess.run([str(binary),event],env=ENV,capture_output=True,check=True,timeout=5)
        assert not result.stderr, result.stderr
    def latest(): return json.loads((D/'latest.json').read_text())
    def fault(): return json.loads((D/'player-fault.json').read_text())
    run('direct'); run()
    assert not (D/'player-fault.json').exists()
    assert latest()['player']['sources'][0]['status']=='unavailable'
    log=L/'SoundPlayer.log'
    log.write_text('ERROR shm startup failed PRIVATE\nmediaPlayerError: 0\n')
    run(); assert not (D/'player-fault.json').exists()
    log.write_text('Audio open error ret=-16 errno=16 Device or resource busy PRIVATE https://PRIVATE/token /private-song.mp3\n')
    run(); f=fault(); e=f['errors'][0]
    assert f['schema']==1 and f['event']=='player-error' and f['generation']
    assert e['source']=='soundplayer' and e['category']=='audio-open-error'
    assert e['raw_backend_code']==-16 and e['errno']==16 and e['message_tag']=='device-busy' and e['preexisting']
    saved=(D/'player-fault.json').read_bytes(); stamp=(D/'player-fault.json').stat().st_mtime_ns
    run(); assert (D/'player-fault.json').read_bytes()==saved and (D/'player-fault.json').stat().st_mtime_ns==stamp
    with log.open('a') as out: out.write('ordinary health PRIVATE\n')
    run(); assert (D/'player-fault.json').stat().st_mtime_ns==stamp
    run('append'); f=fault(); assert f['errors'][-1]['raw_backend_code']==-5 and not f['errors'][-1]['preexisting']
    # Miniapp is discovered only by exact comm and strict fd1 basename.
    proc=P/'123'; (proc/'fd').mkdir(parents=True)
    (proc/'comm').write_text('miniapp\n')
    name='DictPen_20261231_112233.log'; mini=L/name
    mini.write_text('GST_PLAYER error from element PRIVATE code=100 errno=-1 missing plugin PRIVATE\n')
    fd1=proc/'fd/1'; fd1.symlink_to('/userdata/applog/'+name)
    run(); e=fault()['errors'][-1]
    assert e['source']=='miniapp' and e['raw_backend_code']==100 and e['errno']==-1
    assert e['message_tag']=='missing-plugin' and e['preexisting']
    for path in D.iterdir():
        assert b'PRIVATE' not in path.read_bytes() and b'.mp3' not in path.read_bytes()
    assert latest()['player']['miniapp_status']=='found'
    fd1.unlink(); fd1.symlink_to('/tmp/'+name); run()
    assert latest()['player']['miniapp_status']=='not-found'
    assert any(x['source']=='miniapp' for x in fault()['errors']), 'source disappearance must preserve evidence'
    fd1.unlink(); fd1.symlink_to('/userdata/applog/'+name+'.extra'); run()
    assert latest()['player']['miniapp_status']=='not-found'
    (proc/'comm').write_text('other\n'); run()
    assert latest()['player']['miniapp_status']=='not-found'
    # More than a tail: old errors are excluded, partial/oversized/NUL lines ignored.
    log.write_bytes(b'Audio open error ret=-99\n'+b'ordinary PRIVATE\n'*5000+b'Audio open error ret=-88'+b'x'*3000+b'\n'+b'Audio open error ret=-77\0PRIVATE\n'+b'Audio open error ret=-66')
    run(); assert latest()['player']['errors']==[]
    assert latest()['player']['sources'][0]['tail_bytes']==65536
    assert all(x['raw_backend_code']!=-99 for x in latest()['player']['errors'])
    saved=(D/'player-fault.json').read_bytes()
    run('restore'); run('exit'); assert (D/'player-fault.json').read_bytes()==saved
    # Rotation changes identity; same bounded parser, last eight diagnostics only.
    log.rename(L/'retired'); log.write_text(''.join('avcodec_open2 error ret=-%d Permission denied\n'%i for i in range(1,21)))
    run(); errors=fault()['errors']; assert len(errors)==8
    assert [x['raw_backend_code'] for x in errors]==list(range(-13,-21,-1))
    assert all(x['preexisting'] for x in errors)
    assert (D/'player-fault.json').stat().st_size<=32768
    saved=(D/'player-fault.json').read_bytes()
    # Root-owned readonly logs are accepted; group-writable, links, FIFO are not.
    log.chmod(0o644); run(); assert latest()['player']['sources'][0]['status']=='ok'
    log.chmod(0o664); run(); assert latest()['player']['sources'][0]['status']=='unsafe'; log.unlink()
    victim=L/'victim'; victim.write_text('Audio open error ret=-1\n')
    # PRoot presents uid 0 even after chown; ownership rejection remains in the
    # production fstat gate, while this host can exercise the other file types.
    for kind in ['symlink','hardlink','fifo','directory']:
        if kind=='symlink': log.symlink_to(victim)
        elif kind=='hardlink': os.link(victim,log)
        elif kind=='fifo': os.mkfifo(log,0o600)
        elif kind=='directory': log.mkdir()
        else: log.write_text('Audio open error ret=-1\n'); os.chown(log,1234,1234)
        run(); assert latest()['player']['sources'][0]['status'] in ['unsafe','unavailable'], (kind, latest()['player']['sources'][0])
        if log.is_dir(): log.rmdir()
        else: log.unlink()
    assert (D/'player-fault.json').read_bytes()==saved
    # A symlinked log directory is rejected before reading any target.
    L.rename(BASE/'real-logs'); L.symlink_to(BASE/'real-logs',target_is_directory=True)
    run(); assert latest()['player']['sources'][0]['status']=='unavailable'
    print('PASS player recorder: production header; bounded 64KiB tails/8 errors; exact labeled signed codes; privacy; strict miniapp fd1; historical labeling; restart and append dedup; rotation; fault retention; unsafe log rejection; no audio operations')
finally:
    if BASE.is_dir() and not BASE.is_symlink(): shutil.rmtree(BASE)

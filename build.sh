#!/bin/sh
set -eu
cd "$(dirname "$0")"
export TMPDIR=/tmp
python3 tools/fps_rates_build.py
if [ ! -f "${ASSIST_STAGE:-.build/assist}/assist-device" ] || [ tools/assist_device.c -nt "${ASSIST_STAGE:-.build/assist}/assist-device" ] || [ tools/assist_power.h -nt "${ASSIST_STAGE:-.build/assist}/assist-device" ] || [ tools/assist_power_profile.h -nt "${ASSIST_STAGE:-.build/assist}/assist-device" ] || [ tools/assist_transport.c -nt "${ASSIST_STAGE:-.build/assist}/assist-device" ] || [ tools/assist_transport_parent.h -nt "${ASSIST_STAGE:-.build/assist}/assist-device" ] || [ tools/assist_build.py -nt "${ASSIST_STAGE:-.build/assist}/assist-device" ]; then
    if [ "$(uname -m)" = aarch64 ] && command -v cc >/dev/null; then
        python3 tools/assist_build.py --cc cc --out "${ASSIST_STAGE:-.build/assist}"
    else
        python3 tools/assist_build.py --out "${ASSIST_STAGE:-.build/assist}"
    fi
fi
python3 tools/internal_debug_build.py --out .build/internal-debug
python3 tools/internal_lan_relay_build.py --out .build/internal-relay
cp .build/internal-relay/internal-lan-relay assets/internal-lan-relay
cp .build/internal-debug/internal-debug-device assets/internal-debug-device
python3 tools/touch_gain_build.py
python3 tools/pen_tip_build.py
cp .build/pen-tip-guard/pen-tip-guard assets/pen-tip-guard
python3 tools/power_build.py --out .build/power
cp .build/power/awake-helper assets/awake-helper
python3 tools/speaker_build.py
cp .build/speaker/speaker-route assets/speaker-route
cp view/speaker-control.sh assets/speaker-control.sh
cp .build/speaker/libjsapi_speaker_control.so src/libs/arm64/libjsapi_speaker_control.so
node tests/page.cjs
node tests/report.mjs
python3 tools/assemble.py
python3 tools/preview.py
# 避免 CLI 异常退出后捡到上次的中间包。
python3 -c 'import json,pathlib;p=json.load(open("package.json"));pathlib.Path(p["appid"]+"."+p["version"].replace(".","_")+".amr").unlink(missing_ok=True)'
node_modules/.bin/aiot-cli -c -q -p
sh pack.sh

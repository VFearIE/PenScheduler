#!/bin/sh
set -eu
cd "$(dirname "$0")"
export TMPDIR=/tmp
if [ ! -f "${ASSIST_STAGE:-.build/assist}/assist-device" ]; then
    if [ "$(uname -m)" = aarch64 ] && command -v cc >/dev/null; then
        python3 tools/assist_build.py --cc cc --out "${ASSIST_STAGE:-.build/assist}"
    else
        python3 tools/assist_build.py --out "${ASSIST_STAGE:-.build/assist}"
    fi
fi
node tests/page.cjs
node tests/report.mjs
python3 tools/assemble.py
python3 tools/preview.py
# 避免 CLI 异常退出后捡到上次的中间包。
python3 -c 'import json,pathlib;p=json.load(open("package.json"));pathlib.Path(p["appid"]+"."+p["version"].replace(".","_")+".amr").unlink(missing_ok=True)'
node_modules/.bin/aiot-cli -c -q -p
sh pack.sh

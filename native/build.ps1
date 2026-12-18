$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$zig = $env:ZIG_EXE
if (-not $zig) {
  $cand = Join-Path (Split-Path -Parent $root) 'env\pyzig\ziglang\zig.exe'
  if (Test-Path $cand) { $zig = $cand }
}
if (-not $zig -or -not (Test-Path $zig)) { throw 'zig not found: set ZIG_EXE or provide ../env/pyzig/ziglang/zig.exe' }

$cache = if ($env:ZIG_CACHE) { $env:ZIG_CACHE } else { Join-Path $env:TEMP 'penscheduler-zig-cache' }
$env:ZIG_GLOBAL_CACHE_DIR = $cache
$env:ZIG_LOCAL_CACHE_DIR = $cache + '-local'

$outDir = Join-Path $root 'src\libs\arm64'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$out = Join-Path $outDir 'libjsapi_fpsctl.so'
$src = Join-Path $PSScriptRoot 'fpsctl.c'

& $zig cc -target aarch64-linux-gnu.2.17 -std=c11 -O2 -g0 '-Wl,-s' -fPIC -shared -fvisibility=hidden `
  -Wall -Wextra -Werror -Wno-unused-parameter -Wno-cast-function-type -Wno-cast-function-type-mismatch `
  -o $out $src -ldl '-Wl,-soname,libjsapi_fpsctl.so'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Built $out ($((Get-Item $out).Length) bytes)"

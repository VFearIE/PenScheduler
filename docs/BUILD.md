# 正式 AMR 构建

1.1.6 保留 56dz fpsctl 与已验收 Bridge，并从源码构建独立协助、音频、深睡门控与笔头程序。构建不要求秘密注入。`src/pages/index/index.vue` 为生成文件，输入位于 `view/` 与 `tools/assemble.py`。

```sh
pnpm install --frozen-lockfile
python3 tools/quickjs.py --qjsc
QJSC_PATH="$PWD/.build/quickjs/qjsc" python3 tools/prepare_cli.py
# aarch64 Alpine/musl 本机使用 cc；其它主机使用 Zig 0.13.0。
python3 tools/assist_build.py --cc cc --out .build/assist
# x86_64: python3 -m pip install ziglang==0.13.0
# python3 tools/assist_build.py --zig /path/to/zig --out .build/assist
sh build.sh
```

使用 Linux、Node.js 22、Python 3.12、pnpm 10.12.4 和系统 C 编译工具。QuickJS 从官方 2020-07-05 源码构建，核对固定 SHA256，禁用 BIGNUM。UI 是 QuickJS 字节码首字节 01。原生库直接使用仓库内已验收的 glibc AArch64 依赖，不重新编译或替换。

最终安装包为 `8001910000000099.1.1.6.amr`，下划线文件仅为 CLI 中间包。打包核对五份页面/应用字节码、四个原生库及八项辅助资源，重新生成并回读十七项 manifest cert。默认辅助暂存 `.build/assist`，可用 `ASSIST_STAGE` 覆盖，不依赖维护者私有路径。每次正式成包必须确认CLI成功重新编译，不能复用上次的下划线中间包。

## CI 与 Release

PR 和 main 推送运行同一完整构建，不需要维护者凭据。下载 Artifact 中的 AMR 可直接作为安装测试件。合并后 main 产物沿用正式版流程；商店提交仍须符合商店版本和机型政策。推送与 package.json 匹配的 v 标签将自动附加 AMR 和 SHA256SUMS 到 Release。CI 产物若与本机容器版本有时间戳差异，应比较包内文件及行为，不能只比 ZIP 整体哈希。

## 验证

```sh
node tests/model-confirm.cjs
node tests/fpsctl.mjs
python3 tests/restore-c.py
node tests/race.cjs
node tests/page.cjs
node tests/report.mjs
node tests/profiles.mjs
python3 -B tests/hold.py
node tests/deadline.mjs
mkdir -p evidence
node tests/upload.mjs --fixture
python3 -B tests/full_contract.py
```

研究分支不进入正式工作流。后台沿用当前签名接口。公开构建与原始发行 AMR 均含客户端共享协议参数，此参数不能证明客户端身份；真正的服务器管理与账户凭据不应入库。第三方原生依赖的对应源码缺失见 NOTICE.md。

### 1.1.1 speaker helper

Install Zig 0.13.0 (or set `ZIG_EXE` to the installed executable). `build.sh` invokes `tools/speaker_build.py` to produce AArch64/glibc 2.17 `speaker-route` and `libjsapi_speaker_control.so` from source. The existing QuickJS header is used; no external Falcon SDK checkout is needed. The packager includes `assets/speaker-route`, `assets/speaker-control.sh` and the native library in the certificate table.

The host tests `node tests/silent111.cjs`, `python3 tests/silent-hold.py` and `cc -std=gnu11 -O2 -Wall -Wextra -Werror tests/speaker-native.c -o /tmp/speaker-native-test && /tmp/speaker-native-test` use isolated mocks. They do not play audio or change the host mixer. Physical audio tests are separate.

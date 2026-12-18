# 正式 AMR 构建

1.0.9 集成 56dz 的 fpsctl，沿用 1.0.8 的 Bridge、服务地址和协议参数。构建不要求秘密注入或私人历史源码包。`src/pages/index/index.vue` 为生成文件，完整输入位于 `view/` 与 `tools/assemble.py`。

```sh
pnpm install --frozen-lockfile
python3 tools/quickjs.py --qjsc
QJSC_PATH="$PWD/.build/quickjs/qjsc" python3 tools/prepare_cli.py
sh build.sh
```

使用 Linux、Node.js 22、Python 3.12、pnpm 10.12.4 和系统 C 编译工具。QuickJS 从官方 2020-07-05 源码构建，核对固定 SHA256，禁用 BIGNUM。UI 是 QuickJS 字节码首字节 01。原生库直接使用仓库内已验收的 glibc AArch64 依赖，不重新编译或替换。

最终安装包为 `8001910000000099.1.0.9.amr`，下划线版本文件仅为 CLI 中间包。打包脚本核对版本、四个字节码、图标、原生库哈希，并重新生成及回读六项 manifest cert。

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

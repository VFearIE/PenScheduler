# 笔上调度 · PenScheduler

有道词典笔 Falcon / miniapp 帧率工具。1.1.1 使用同一个 AMR，发行日期为 2026-12-21。项目原创代码使用 **GPL-3.0-or-later**；上游版权和第三方组件说明见 [NOTICE.md](NOTICE.md)。

## 下载与安装

从 [Releases](https://github.com/VFearIE/PenScheduler/releases/latest) 下载 `PenScheduler-1.1.1.amr`，通过支持的 miniapp 安装器安装。附件 SHA256SUMS 用于校验下载。不要安装下划线版本的 CLI 中间包。

## 功能

- 60、48、45、30、20、10 六档目标帧率。
- 点选立即反馈；后台 240ms 合并及 1.2 秒最小提交间隔，旧回执不覆盖新选择。
- “开机保持设置”统一恢复帧率、极致模式和已选择的无声模式，支持旧脚本迁移与全新安装。
- 两类动画测试、实时性能读数、可手选机型与 5 秒风险确认。
- CPU、电池监控，横竖屏布局，详细适配诊断与双档负载比。
- 大号红绿检测结论，不可用弹窗可直接上传运行日志。

大字表示目标档位，负载比是调节响应的间接指标，不是实时 FPS。保持助手只在用户启用后运行，不修改系统库或其他应用。

## 无声模式

基于 [Magniswan/kill-speaker](https://github.com/Magniswan/kill-speaker) 继续适配。开启后禁用板载扬声器并保存选择，退出应用后独立守护继续运行；开机恢复由“开机保持设置”统一控制，首次开关交互会展示三秒阅读提示。关闭开机保持不恢复当前扬声器，关闭无声模式才恢复原状态。卸载前请先关闭无声模式和开机保持。

X7 Pro Y02 V10 与 P5 Almond V2 使用独立 AW883xx 功放开关，避免更改包含有线耳机的 Playback Path；原有 RK817 设备匹配与控制路线保留。未知型号、控件不符或候选冲突返回不可用。功能仍须在正式使用场景前实际确认；蓝牙/有线耳机、误触音量以及重启后的实际音频结果由使用者验收。

## 机型

首次启动或从工具栏的“机型选择”进入。手选与检测结果不一致时，请核对风险提示。5 秒后可按红色“确认修改”。确认后优先使用手选策略，切换策略前停用原保持。应用保留原生参数检查，遇到不兼容的引擎会拒绝调节。

- A 类包含 X7 Pro、Space X、X7、X7P 长续航，使用原厂调帧接口。
- B 类包含 X6P、P6，集成 [56dz 的 X6P 适配](https://github.com/VFearIE/PenScheduler/pull/1)。运行时使用 fpsctl 模块，保持使用配置挂载，实际生效受固件加载时序影响。
- C 类包含 P5。启用保持后，桌面启动或唤醒时短暂显示恢复页，读回目标档位后退出。P5 已验证档位恢复，实际显示性能需单独测量。
- D 类为暂不支持类，X3S/Cherry 默认归入该类；调帧及帧率开机恢复禁用；无声能力独立识别，其余工具、检测和远程协助可用。手选其他类别沿用原有 5 秒风险确认，未知固件可能使桌面崩溃。
- 五击版本号可主动开启开发者协助。独立进程，默认120分钟，续期保留六位码；服务器可撤销，无用户终端界面。

## 社区 PR 与正式构建

欢迎提交 PR。每个 PR 和 main 推送都运行 [GitHub Actions](https://github.com/VFearIE/PenScheduler/actions)，使用锁定依赖和固定版本 QuickJS 编译完整 AMR，生成可下载 Artifact。无需维护者密钥、本地参数或构建后的人工补包。

PR 合并后，main 的产物采用正式版同样的代码、服务配置、原生库和打包流程。上架仍需遵守商店自身的审核、版本与机型要求。推送 `v<package.json版本>` 标签会自动把 AMR 和校验文件附加到对应 Release。

```sh
pnpm install --frozen-lockfile
python3 tools/quickjs.py --qjsc
QJSC_PATH="$PWD/.build/quickjs/qjsc" python3 tools/prepare_cli.py
sh build.sh
```

完整说明见 [docs/BUILD.md](docs/BUILD.md)。

## 主线与研究分支

主线沿用已过审、已验收的 `bridge` 集成。自研原生模块和无客户端密钥上报方案保存在 [`development/own-native-module`](https://github.com/VFearIE/PenScheduler/tree/development/own-native-module)，属于尚未完成真机验收的独立研究，不参与 main 正式构建，也未部署到生产服务器。

## 公开内容

正式版关于页、公开服务域名、IP 回退和客户端内置的协议签名参数保留。该参数在任何发行 AMR 中均可提取，不作为可靠的客户端身份凭据。GitHub Token、后台管理口令、SSH 私钥、用户原始日志、崩溃转储、个人账号和私人备注不入库。

历史恢复情况见 [docs/HISTORY.md](docs/HISTORY.md)。维护者：VFearIE；欢迎通过 Issues 反馈。

1.1.1 变更、验证与待验收范围见 [1.1.1 验收记录](docs/RELEASE-1.1.1.md)；此前实机证据见 [1.1.0 验收记录](docs/RELEASE-1.1.0.md)。

# Audio diagnostics 1.1.3

音频诊断只在用户手动上传运行日志的既有流程中启用，补充说明和发送确认流程保持原样。调用方式为 `collectInfo(read, active, deadline, {runtime:true, dir, audioAdaptation:true})`。不传 `audioAdaptation:true` 的所有 `collectInfo` 调用以及 `collectRuntimeInfo` 均不读取 ALSA。采集结果作为 `info.audio` 随既有 JSON 上传；本模块没有网络请求、自动上传、音频播放、音量设置、控件写入或配置生成。

## 可复验接口

`audioDiagnosticsCommand(dir='')` 返回固定只读 shell 字符串，可由已授权的外部诊断工具执行。`parseAudioDiagnostics(raw, uiSnapshot)` 只解析采集输出，不执行命令。`collectAudioInfo(read, dir='', active=()=>true, budget=2000, {uiSnapshot}={})` 执行一次固定脚本并返回 schema 1 对象。普通应用应通过上传流程的显式开关使用，不能挂到启动、后台轮询或运行时采集。

可选 `uiSnapshot` 必须包含 `source:'ui_snapshot'`，仅接受已知 status/error，输出单独的 `ui_snapshot` 对象，不提升 native helper 可用性或支持判定。当前不执行 native probe 或旧版 status/diagnose。旧版 speaker-control 的 status 会创建目录和事务锁，不符合本次约束。`helper.available/version` 和 `app.status/error` 因无原生只读证据而保留 null；可见 missing。

## 字段

| 字段 | 含义和边界 |
| --- | --- |
| `schema_version`, `read_only`, `complete` | 当前 1、true；仅看到末尾完成标记才 complete=true，超时部分结果明确 false |
| `limits`, `duration_ms` | 执行上限和耗时 |
| `coverage`, `missing` | identity/cards/pcm/controls/app/owners/amplifiers/headphone/helper 各组读取覆盖；partial/unavailable/empty_or_denied 不冒充 read |
| `identity.compatible` | 保留 DT compatible NUL 列表的原始顺序，逐项转数组；2048 字节/128 项上限；异常或截断使 compatible_complete=false |
| `identity.model/board/kernel/board_policy` | DT model、PCBA、uname -r；白名单文本；known_aw/known_rk817/unrecognized 仅诊断分类 |
| `card_names`, `cards` | /proc/asound/cards 的安全名称、card0..7 的 id、control 节点 readable/writable 和枚举结果；失败不回填 false |
| `pcm` | /proc/asound/pcm 的播放卡号/设备号/安全 codec 名称/播放子流数，最多 16 条；丢弃蓝牙、MAC、用户标识名称 |
| `controls` | 有界 numid/iface/name/index；仅已知候选补 type/access/count/items/item_names/values/locked；未知控件仅枚举，元数据和值 null |
| `candidates` | 每卡 aw_dev_0_switch / Playback Path；最多 16 个；discovery_only=true、trusted_supported=false；evidence_matches_known_shape 只表示可见形状与已知板型一致，不能作为启用凭证 |
| `rejection_reasons` | unknown_board、not_selected_by_trusted_profile、control_missing_or_unreadable、access_denied、control_access_unverified、multiple_amp_candidates/ambiguous、locked_owner_unverified、snapshot_conflict_unverified，以及截断/超时等固定原因 |
| `app` | silent_mode/sleep_mode/runtime_intent 三态；只有合法 0/1 才转布尔；原生 status/error 缺失为 null |
| `owners` | 仅本应用固定 holder.pid/watcher.pid 收据；pid/start_ticks 与该 PID stat/cmdline 精确比较；仅比较结果输出，cmdline 不输出；收据没有 boot ID，boot_verified=false |
| `snapshot` | 只记录本应用 previous 快照是否存在；不读二进制快照内容、不推断冲突，conflict=null |
| `amplifiers` | 仅已知 awinic/ti/nxp 功放 compatible 和绑定 driver basename；最多 8 个，不暴露 I2C 地址或 sysfs 完整路径 |
| `headphone.connected` | 固定 h2w/extcon 路径的 0/1/2 或 HEADPHONE=0/1；读取失败 null；不读蓝牙名称和地址 |

控件 access 是 amixer 报告的权限，不等价于实际可写授权；locked 仅在 amixer 元数据含 l/L 时可见，不主动锁控件。不输出其他应用的 ALSA owner PID。已有快照只提示仍需原生验证，不将“存在”误认作“冲突”。原生支持判定、保存/恢复路径、板型白名单均不由日志修改。

## 固定命令与上限

一次调用执行 `timeout -s KILL 1 /bin/sh -c <fixed-script>`，外层 `head -c 49153`；JS 等待最多 2000ms，没有 timeout 工具则不运行脚本。内层所有命令共享 1 秒总超时，不单独累积 8 卡超时。外层超时只读失败不重试，active 取消不接纳迟到结果。POSIX timeout 不足 1100ms 可用预算时完全跳过。

固定读取源：`head -c` 读取 /proc/device-tree/{compatible,model}、/proc/asound/{cards,pcm}、/proc/asound/card0..7/id；`get_pcba_version`、`uname -r`；`amixer -c N controls` 与 `amixer -c N cget 'name=aw_dev_0_switch'` / `cget 'name=Playback Path'`。不存在 cset/sset、scontrols/scontents 全量 dump、锁定、播放或动态控件名查询。

最多 8 卡，每卡枚举最多 16 行且总枚举最多 48 行，预留最多 16 个已知候选明细，输出 controls 总数最多 64。设备树读取 2049 字节用于检测 2048 字节溢出；cards 3072、PCM 2048、每次枚举 3072、每次候选 cget 1024 字节。最多检查 32 个 I2C compatible 文件，保存最多 8 个匹配功放。仅合法本应用数据目录允许读取 silent_mode/sleep_mode 及固定本应用收据；不扫描进程、fd、用户文件、网络信息或任意 sysfs 属性。

JS 只解析前 49152 字符，shell 实际输出限制为 49153 字节；最终 `utf8(JSON.stringify(info.audio))` 限制 20000 字节，必要时裁剪数组并标 truncated。保持既有整包 256KiB 上传限制。未解析的原始命令错误、stderr、未知 JSON 字段和原始文件内容不入 info。字符串采用字符白名单并拒绝 MAC、邮箱、长数字、密钥类字段、蓝牙设备名称等敏感模式。

上传沿用原有 deadline，音频预算 `min(2000, deadline-8000-Date.now())`。音频位于 overview 之后、其他详细报告查询之前，同样服从采集窗口；不占用原预留给帧率测量与恢复的 8 秒。完整报告预算 20 秒没有延长。可能不完整时如实记录 complete=false、missing、collection_partial，绝不扩大预算或自动播放弥补证据。

## 离线验证

运行 `node tests/audio-diagnostics113.mjs`、`node tests/report.mjs`、`node tests/diagnostics.mjs`、`node tests/diagnostics-upload.mjs`、`node tests/upload.mjs`、`node tests/deadline.mjs`，以及 `git diff --check`。音频测试只模拟读取，使用 `/bin/sh -n` 检查脚本语法，不在设备执行采集。覆盖未知 board 唯一 AW 候选与已知 board 证据区别、非 card0、多个功放、禁止 AW 板降级共享 Playback Path、锁/权限/快照不确定性、无 amixer、超时、部分、预算耗尽、取消、隐私过滤、字节/数量上限，以及无开关零额外 ALSA 命令。

## 后续日志索引与局限

服务端可按 schema_version + compatible[0] + card.id + 控件稳定身份归档现有上传日志，将新 board 收到候选 catalog，聚合缺失项和拒绝原因，用于人工复核下一版适配。catalog 是现有日志索引，不产生新的自动上传，也不转化成设备写白名单或自动 profile。numid、card 编号不能视为跨启动稳定身份。

“80%”是希望日志提供的大部分适配线索的覆盖目标，不是成功率承诺。没有真机推送或声学测试，不能证明实际出声、耳机隔离、功放静音质量或安全恢复。1 秒 shell 在慢机、权限受限、旧 amixer 或驱动阻塞时可能只得部分数据；ALSAmixer 文本缺字段、不提供锁 owner、无原生 probe 时保留未知，拒绝猜测。旧 helper 对长续航板型可能仍拒绝；新日志分类不能代表设备已安装二进制已扩展支持。

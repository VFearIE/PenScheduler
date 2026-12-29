# 增强运行日志：诊断证据包

日志不以2MB为目标，也不按体积判断是否有价值。单份大小随设备能力、可读取内容及故障状态变化；不填充无用数据。客户端默认保留至多4MiB原始内容、6MiB序列化预算，每个文件256KiB、每组768KiB，采集45秒有界；服务器8MiB接收硬上限用于资源保护，不代表每份应达到该大小。

## 新增可用证据

- 原厂休眠/唤醒脚本、输入配置/处理脚本、启动脚本及完整设备树compatible：原始字节Base64、原/后/采集摘要、长度、采集前后文件状态。可独立复算SHA256，还原CRLF/NUL/非UTF8字节。没有再把清洗后的文本冒充原件。
- 音频：完整声卡/PCM信息、每卡控件清单及cget只读值，扬声器/codec驱动元数据。按name/modalias/driver匹配数字I2C地址路径，不仅凭目录名猜。
- 输入与显示：节点能力、屏幕/背光/DRM/CPU状态；无法取得的轴分辨率明确标注，不猜测。
- 运行时：两次间隔采样的进程统计、相关库映射、技术设备fd、指定挂载；渲染引擎/miniapp文件身份与ELF信息，不上传大二进制。
- 本应用启动脚本、设置、保持和恢复票据、保活/笔头回执、两槽诊断事件及保持事件原件。自身文件严格验证规范路径，未知/缺失状态明确报告。

每组/文件显示耗时、complete、missing/permission/unsupported/timeout/truncated/changed/hash-mismatch等，不再以一个“采集成功”掩盖缺项。不会读取任意系统日志、账号、密钥、进程环境、命令行或其他应用用户内容；采集只在用户主动上传时触发，不启停helper、不写音量/休眠/输入状态。

## 触控倍率与输入适配增量

主动上传采集固定 `touch_gain_mode`、`touch_gain_factor`、`touch_gain_seen`、`touch.resume`、`touch-boot.sh`，及休眠 `profile.identity` 等共50个原件项、13组技术诊断、63项。前三个设置优先于事件原件采集；保留4MiB原始/6MiB上传预算及规范路径校验。没有确认名称与格式的 `touchboot*` 回执不遍历、不猜测。

2026-12-29新增独立电源命名空间/挂载所有权、数值电源配置、音频PCM/DAPM、输入驱动、音频/输入设备树和电源设备树、触控ELF结构分段。设备树仅技术节点与显式属性，包含声卡codec phandle、I²C驱动/of_node及声道属性，不取完整DTB。触控读取精确ELF头、程序/节表与可用时相关符号，不上传整个引擎库；缺readelf保留unsupported。各命令低于3600字符，防止原厂shell长度限制；拓扑任务分流、输入proc表有界块读取，避免逐字节读取超时。脚本名在诊断argv拆字转义，避免采集自身被误判成深睡脚本正在运行。

`collectEvidenceInfo(read, dir, active, deadline, onProgress, options)` 新增可选第六参数；前五参数不变。仅识别 `options.touchState`，由页面主动读取原生 `status()` 后解析JSON传入：`{ok, available, enabled, multiplier, reason, scope, calls}`。调用开始复制字段，采集器不加载或调用原生模块、不执行状态回调。旧调用继续有效，未知字段不会透传。

输出 `evidence.touch_gain` 与 `evidence.summary.touch_gain` 同值。`selected_factor`、`selected_enabled`、`seen` 只解析长度、前后stat、两次源摘要及采集摘要验证通过的ASCII原件；倍率0.1–10、步进0.1。默认2.9只记录为策略信息，缺文件仍为null，不填成已保存偏好。`actual_factor/enabled/available/native_ok/support_reason/scope/calls` 来自原生状态，字段缺失或无效保留null，布尔false不会被吞掉。`factor_mismatch`、`enabled_mismatch` 仅在两端可知时计算，`source`和独立`missing`说明来源与缺口。倍率是用户选择，不代表满意度、触控采样率或实测延迟。

`boot_restore` 保留已验证resume短标记与脚本存在性；`confirmed`始终null、`reason=receipt-contract-unavailable`，脚本或unconfirmed标记不能证明开机恢复成功。触控对象的complete仅表示所定义字段覆盖，不替代原有文件/组完整性统计。

输入组新增modalias、总线/厂商/产品/版本、驱动链接、电源运行状态和固定设备树触控属性。设备树只读取规范路径下固定属性，原始Base64保留NUL/大端数值，属性软链接越界标为partial。轴分辨率仍明确 `unavailable-without-EVIOCGABS`，不读 `/dev/input/event*` 事件流。离线18组原件/状态回归、8组隐私及新增真实shell能力采集回归通过；Space One已用实际新采集器只读取得407892B JSON、324765B实际原文，31.68秒。音频控件、PCM/DAPM、输入、两组设备树均complete；缺少尚未启用功能的回执、内核缺PID/user namespace、缺readelf如实标missing/partial。该样本通过ADB执行相同shell采集代码，未冒称原生QuickJS上传或服务器收件已验收。下述34文件/7组等数字为此前实机样本记录，不是本增量的采集项数。

## 用户交互

摘要3–22%、证据22–79%、负载检测80–86%、整理86–94%、上传95–99%。等待时500ms平滑估算，真实阶段完成后推进；百分比是任务估算，不代表字节传输实测。只有服务器确认才100%，离开/取消/完成清理计时器。上传确认页显示实际证据大小和范围，允许补充备注或取消。

大正文按16Ki字符分块暂存，避免单命令超长；提交前字节数和SHA校验，原子替换。最终提交时取消会清掉本次正文，发送入口仍绑定原会话，避免已取消任务上传。上传期限随体积扩展并保持有界。

## 后台

保留旧摘要、用户备注和鉴权协议。上传单独8MiB上限；管理请求64KiB，原协助通道68KB限制保留。默认详情只显示覆盖摘要和折叠编码，原始JSON及文件按需下载；下载不改原字节。列表只缓存轻量元数据，不缓存数兆正文。

## 验证与边界

已验证10组基础+新增事件隐私/完整性回归，2.4MB级多字节分块原子性、末尾取消、后台7项容量兼容测试和UI摘要；新增三个审计阻塞已修并复核通过。最终X7原生QuickJS采集20.6秒、约231KB，含34个原始文件项和7组诊断；20份原件通过字节数与摘要复核，59个音频控件结果保留。上传编号202612281615307，服务器成功确认后取回核验；其中功放扫描超时及未安装readelf等限制仍明确保留，未把不完整组记为完整。

离线提取：`python3 tools/extract_evidence.py 日志.json 新输出目录`。输出原件与INDEX.json，校验captured/original摘要；不会执行提取出的脚本。最终样本提取结果为34文件项、20份verified、0份invalid、7组诊断。

公网2,479,709字节测试数据存储精确回读，轻量列表514字节。该测试含明确synthetic字段，不作为真实机型适配样本。增大容量不意味着所有适配都能免真机：音频声学效果、持续唤醒和未知原生布局仍需设备验证；本轮优先解决“缺原厂原字节/缺控件/缺失败上下文”这些日志本应能解决的问题。

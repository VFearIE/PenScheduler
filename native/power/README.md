# 共享深睡门控核心（1.1.6）

`awake-helper` 为独立静态 aarch64 程序，用户持久选择与开发者协助租约共用 canonical `APP_DATA/power`。协议仍为 PSAW113；user-off 不撤销 assist，最后一个持有者离开才清理。命令包括 status/probe/user-on/user-off/maintain/reset 及 assist-acquire/renew/release。

当前实现保留原厂 input-event-daemon 运行，只将经审阅的 `/usr/bin/system_sleep_wakeup` 临时 bind 到本应用的消费脚本。正常降暗、息屏、原厂按键/笔头/传感器监听以及原厂降频继续执行。没有伪造音乐、OTA、电话标记，不写 Wi-Fi、蓝牙、RTC、CPU/GPU 或屏幕节点，也不执行历史休眠请求。它阻止受审阅的原厂深睡路径，不承诺阻止任意第三方直接内核 suspend 或物理强制关机。

1.1.3至早期1.1.5曾暂停原厂输入守护；1.1.5最终补丁已移除该做法。`stop_intent`、SIGUSR1/SIGCONT及有界传感器恢复仅为清理旧事务保留；新事务不设置暂停意图。不能根据旧版验证中的 S→T→S 要求当前服务为T。

## 事务与恢复

私有目录要求root所有、0700并逐级拒绝符号链接。命令锁、服务锁及全局锁串行化拥有者；PID/start/executable inode、boot ID、挂载ID/私有脚本inode共同验证身份。独立watchdog在任何挂载变更前握手就绪。durable cleanup.receipt记录意图，清理失败保留收据和锁、报告pending，不允许删除helper伪装成功；不卸载第三方替换层。

1.1.6 将常驻核验由200ms改为1000ms，并合并每轮重复的proc身份读取。独立watchdog的4秒超时不变；服务死亡由通道EOF立即触发清理，用户释放/owner过期正常在下一轮核验响应，wait_released仍为有界3秒。cleanup重试200ms未改。

## 准入与构建

追加式历史profile索引保持：普通Y02=0、Almond-v2=1、Y02-1=2、Space One `RK3562_Y03_V0`=3。原精确DT/脚本/handler与动态Idle数字匹配路径保留，兼容已验证设备；它不再是唯一准入条件。

先前自动适配失败的原因是把硬件身份和整脚本文字当作能力：新板、注释、固件里不走的其他板分支都阻断了相同的门控能力。新 `idle-capability` 路径不读取型号白名单、不要求SoC或三个文件哈希相同；它验证本功能真正需要的有限执行边界，而不判断任意shell等价：

- CONFIG是root普通文件、不可组/其他写、≤64KiB、单行≤1024字节；有限section、全行注释、键值严格解析，拒绝重复section/NUL/CRLF/未知规则。
- [Idle]恰有降暗、息屏、独立深睡、reset四条，秒数有界且递增。深睡只接受独立 `system_sleep_wakeup` 或 `/usr/bin/system_sleep_wakeup`；降暗/息屏/reset、已知RADIO/滑盖命令按完整token序列验证，保留执行。输入listener路径允许硬件差异。没有靠关键词匹配，也没有泛化删空白。
- 拒绝深睡链上前置/后置命令、`sh -c`、管道、重定向、变量/命令展开、后台、其他suspend入口与未知按键执行规则；不能证明安全分离的固件明确拒绝。
- sleep/handler/system_post_wakeup必须是root普通可执行脚本、不可组/其他写、固定sh/ash shebang、有界稳定读取。脚本主体视为opaque，从不执行、解释或声称等价；只将独立sleep入口整体bind为exit0，原handler和恢复路径不改。故脚本内容变化无需板型特批，脚本内容本身不会成为我们执行的代码。
- 绑定前重核分析过的sleep/config原字节；能力模式每轮重新解析CONFIG，越界则撤销自有门控。任何时刻仍可能有其他root服务直接suspend，本功能只承诺所验证Idle入口；运行中root改配置存在至多一轮检测窗口，不承诺拦截对手root。

status/probe新增identity_match、compatible_hex，使用实际完整DT原字节作诊断，安装前原子保存profile.identity（含boot ID/模式/索引/实际DT）。能力profile使用保留值−2，不改变0..3；UI识别idle-capability，首次probe合并能力元数据，活跃guard不重新probe。user、assist/SSH共享同一awake-helper和canonical data/power；assist_power_profile.h是无引用遗留表，没有第二份型号门槛。

拒绝原因明确区分capability-config-file/syntax、capability-idle-chain/boundary、capability-input-rule、capability-sleep-file/handler-file/recovery-file；运行中越界为capability-config-changed。旧精确已知设备在能力路径也不通过时保留其原具体stock/input mismatch原因。未知shell结构拒绝后不自动执行原脚本或改原厂输入；扩展语法需要针对完整新结构添加规则和负例，不需每台设备白名单。

Space One实取配置使用 `hyn_ts`，保留 `KEYPAD_SLIDE:0/1` 的 `freq_adj high; sleep 0.1; hal-screen reset; system_post_wakeup`；实取Idle为150/180/780秒，handler可按bright_time生成减30/原值/加600秒。深睡脚本在Y03先走BES关闭Wi-Fi/蓝牙，设置+10800秒RTC并按LTE条件进入飞行模式，再写内核mem；还包含IRQ100后二次mem、RTC唤醒自动关机分支。因此只门控此完整审阅入口，不主动调用其任何部分；原厂正常降暗/息屏、滑盖与reset继续执行。补充读取的system_post_wakeup保留原厂LTE/无线恢复路径，不纳入新的门控目标。

生成器证据为repo外 `../evidence/baseline/{x,p}`、`../evidence/longlife`、`../evidence/space-one`。Space One由adb pull原始取证并与设备端SHA256复核，详见 `../space-one-adaptation/POWER.md`（相对repo）。当前工作区历史证据目录缺失，旧三个目录由修改前profiles.c原字节还原，来源单独记录，不冒充新真机取证。`python3 tools/power_profiles.py` 重建精确嵌入表；不接受PTY文本备份。

构建：`python3 tools/power_build.py --out .build/power`，交叉编译可用Zig0.13/`--zig`，或aarch64 musl `--cc`。包内为 `assets/awake-helper`，运行副本0700，协助侧使用共享canonical根。

## 本轮验证

`python3 tools/power_test.py`：29项profile、71项状态机通过（34原核心+8长续航+18 Space One+11能力路径）。新增未知board/SoC、非基线脚本/handler、assist无STOP、实际DT回执、拒绝命令拼接/另一suspend入口、运行时配置越界撤销，以及不安全权限/解释器/恢复入口负例。未知源含执行哨兵，验证从未触发。

`python3 tests/power-capability117.py`：59项完整语法正负例通过。`node tests/awake-capability117.cjs`：首次probe成功、后续空闲status、活跃assist不probe、实际身份字段保留。已有awake-backend113/awake-upgrade115/awake-compat116/sleep-retry117回归通过。

`python3 tests/power-profiles117.py`：旧表12个文件SHA与四个DT/索引固定、生成器与C/header一致、重复生成确定性、缺失原件不改输出。`python3 tests/input-config113.py`：72项动态Idle通过，设备列表取自PROFILE_SPECS。`python3 tests/sleep-process117.py`：实际休眠调用保守拒绝，读取脚本不误报。生产awake.c/profiles.c以 `gcc -std=c11 -Wall -Wextra -Werror -Wno-misleading-indentation -fsyntax-only` 通过。Space One本轮只有设备读取和主机mock，未构建共享assets/.build，未部署或进行真机门控测试。

这是隔离mock系统调用与真实进程身份测试，不替代正常息屏、Home/笔头唤醒、蓝牙音频及长期网络的真机验收。1.1.5最终补丁已由用户验收Home/笔头点亮恢复；1.1.6新轮询节奏的真机证据另见发行记录。

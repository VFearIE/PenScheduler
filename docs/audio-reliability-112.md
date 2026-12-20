# 无声守护 1.1.2 实现与验证交接

已修改音频独占范围：`native/speaker/route.c`、`native/speaker/jsapi.c`、`view/speaker-control.sh`、`tests/speaker-native.c`、`tests/speaker-module.c`；新增 `tests/speaker-watch.py` 及本文。未修改 `view/speaker.js/page.js/startup.js/hold.sh`，未提交 Git，未替换已打包 assets 或二进制。共享工作树其他修改属于主线程。

## 已实现

- 原生 holder 使用 monotonic 截止时间，每 30 秒一次健康检查。健康时仅核对声卡/完整控件 profile、锁归属和读回，不重复写控件；查询不断到来也不会无限推迟健康检查。选择低频有界检查，未订阅所有 ALSA 事件，以免无关控件变化导致高频唤醒。
- 发现控件值漂移时，仅在确认 profile 与本应用锁所有权后写回 OFF/Disable；锁丢失时尝试重新取得，其他 owner 占用则失败关闭 fd。驱动失联先关闭旧 fd，下一周期重新扫描，只有完整保存身份一致才重新施加。卡号与 numid 允许重建后变化，板型/card/control/backend 等保存身份不得变化。
- `status` 仍然只读。只有 holder 的 fd 仍拥有锁、控件 profile 完整匹配且读回 OFF 时才报告 blocked；否则回 interrupted/error，不用保存选择代替有效保护。
- 持有期间以及重新拉起时保留第一次保存的 previous，不再因 firmware 把控件重置为 Enable 就覆盖恢复基线。
- 异常退出、SIGTERM/SIGINT 取消、初始化失败均不再自动写回 previous。只在明确 `restore` 时恢复；失败保留 previous 以便重试。死亡进程遗留 socket 在确认无人监听且恢复成功后清除。
- 明确 `disable`/合法 boot 后，脚本创建 `/run/pen-speaker-control/enabled` 并运行一个 flock 单例 watcher。每 30 秒检查一次 holder 死亡，必要时重建；健康查询使用 `timeout -k 1 2` 且关闭继承的锁 fd，正常存活不重复创建。status 不开启 watcher。boot 仍必须满足 `silent_mode=1`。
- watcher/holder PID 收据含 PID 与 `/proc/PID/stat` starttime，并验证完整 cmdline 和当前安装路径。取消仅终止匹配的本应用进程，拒绝复用 PID、错误 birth、其他进程和其他安装路径。退出回收自己 sleep 子进程；holder/sleep 不继承 watcher/transaction 锁 fd。
- `restore` 先移除 enabled、停止并短时等待归属匹配的 watcher/holder，再恢复硬件；超时/无法释放时报 busy，不宣称成功。成功删除 PID 收据。保留 transaction/watcher.lock 空文件，不通过删除锁文件制造新旧 inode 并发。
- 检查 `data/reset.pending`：boot 跳过，disable 返回 `error stopped`，watcher 在下个周期停止重建并退出，restore 始终允许。执行还原时不能只等待周期退出，必须调用 restore 立即取消。
- status 若底层 ready 但 enabled/本应用 watcher/holder 仍存在，返回 interrupted，让现有 resetAudio 进入 restore。无音频 profile 且没有 previous/socket/运行意图的设备维持 unsupported；restore 对完全无残留的 unsupported 设备返回 ready。存在残留却 profile 消失时返回 route 错误，不让主线程按 unsupported 忽略未恢复状态。
- QuickJS 保持默认对象与具名 `start(2)`、`pollResult(0)`、`displayConfig(0)` ABI。已结束但未被界面轮询回收的准确子进程可在下次 start 时回收；非零退出、信号/超时退出、输出溢出不再采信成功前缀，返回 error command。
- 保留上游 Orange/RK817 控制路线。X7/P5 仍只控制独立 AW883xx 的 `aw_dev_0_switch`；没有增加型号或泛化控件白名单，没有控制有线/蓝牙 Playback Path。

## 验证结果

全部在主机临时目录或模拟 syscall 中完成，没有执行真实设备 enable/disable/restore、播放、重启或驱动控制。

1. `gcc -std=gnu11 -Wall -Wextra -Werror tests/speaker-native.c -o /tmp/ps112-speaker-native && /tmp/ps112-speaker-native`：通过。覆盖原 profile/歧义/旧快照/锁/IPC 测试，以及值漂移、锁丢失、驱动失联后重连、取消不恢复、只读状态必须拥有锁、控件变名/其他 owner 拒绝写入、原基线不可覆盖和 interrupted 恢复失败回执。
2. `python3 tests/speaker-watch.py`：通过。实际执行 shell + inert C 假 loader，路径全部改为 TemporaryDirectory；覆盖只读不启用、boot 无选择跳过、重复启用不重复 holder、杀死假 holder 后重建、restore 后不重施加、PID/birth/cmdline 校验、reset.pending 阻止/取消、无控件无残留恢复成功与有快照必须失败。
3. 实际 QuickJS 2020-07-05 源码位于 `/var/minis/workspace/PenScheduler/.build/quickjs`。以 `tests/speaker-module.c` 和其中 quickjs.c/libregexp.c/libunicode.c/cutils.c 链接，使用 `-D_GNU_SOURCE -DCONFIG_VERSION=\"2020-07-05\" -lm -ldl -lpthread` 编译：通过。验证默认/具名导入、函数 arity、非法动作拒绝，以及临时 inert 脚本的成功、失败退出、超长输出、放弃轮询后的重入回收。
4. 原生源码 host 编译使用 `-std=gnu11 -Wall -Wextra -Werror`，jsapi 另沿用构建脚本的 `-Wno-unused-parameter -Wno-cast-function-type`：通过。直接对 vendor QuickJS 头启用 unused-parameter 的一次尝试失败于头文件未使用参数；加项目既有抑制后通过。
5. `sh -n view/speaker-control.sh`、`git diff --check`：通过。未生成发行包，主线程负责最终交叉构建与打包。

## 只读现场证据与边界

2026-12-20 本次短调用均使用 `timeout 8 adb -s ... shell ...`，只读 get_pcba_version、MAC、compatible、/proc/asound/cards/card*/id、amixer cget、ps、/proc/PID/stat/cmdline/fd、/run 目录。没有写设备文件，没有执行应用私有脚本。

- X7 `192.168.222.144:5555`：board `RK3562_Y02_V0`，MAC `60:7d:09:96:00:13`，首 compatible `rockchip,rk3562-y02-v10`。card0 `rockchipaw883xx`，`aw_dev_0_switch` numid52，Disable/Enable，当前 values=0、`access=rw--l---`。现役 holder PID1242/starttime585，cmdline 精确为 loader + `/userdisk/secondary/miniapp/data/mini_app/pkg/8001910000000099/data/assets/speaker-route hold`；fd3=controlC0、fd4=socket；锁/previous/socket 当前存在。
- P5 `192.168.222.20:5555`：board `Almond_V0`，MAC `4c:11:54:84:6f:6f`，首 compatible `rockchip,rk3566-almond-v2`。card1 `rockchipaw883xx`，同控件 numid4、当前 values=0、`access=rw--l---`。现役 PID1809/starttime1716，cmdline 为 loader + `/userdisk/miniapp/data/mini_app/pkg/8001910000000099/data/assets/speaker-route hold`；fd3=controlC1、fd4=socket。P5 ps 输出会截断路径，不能靠 ps 未显示完整 speaker-route 判定守护死亡。
- 两台现役 holder stat 的 utime/stime 均为 0，本次只能证明采样时存活、持锁且控件读回 Disable，不能证明实际物理静音、驱动内部工作状态、长期待机稳定性或电池收益。
- P5 的长待机/息屏触发只是用户猜测；本次没有复现或证实根因。修复的是源码中可直接确认的状态失真、退出恢复、重建缺失和取消/归属缺口。
- X7P 长续航没有硬件或声卡证据。已有 `/var/minis/shared/PenScheduler-109/X7P-long-startup-20261217.md` 仅记录 RK3562 Y02-1 LP4 V10/Linux5.10.160 与旧版开机入口缺失，未记录 compatible/ALSA card/control 枚举；不能据此匹配普通 X7 的 AW profile。若首 compatible 不等于 y02-v10，会进入保留的原版 RK817 分支；只有精确 RK817 card/Playback Path profile 才可用。若 compatible 相同但 card/control 枚举不符，也会拒绝。暂不增加长续航支持声明，需该机首 compatible、固件、声卡ID、控件完整枚举及现有错误回执。

## 主线程集成要求

- 不需要新增 JS API 或 `reset complete` 命令，沿用 status/restore，`ready integrated` 即音频事务回执。完整还原须先写 reset.pending、停止会重施加的 boot/保持入口，再统一运行音频 restore（仅用户确认后）；不要在 restore 前删除 data/assets 的脚本或 native binary、运行期 previous/socket/收据。
- 音频成功条件：restore 成功后 status=ready，enabled 不存在，previous 不存在，route.sock 不存在，归属匹配 watcher/holder 已退出；transaction/watcher.lock 可以保留空文件，进程退出即释放内核锁，不要把文件存在当锁仍占用，也不要 unlink 活跃锁。
- resetAudio 对 status unsupported 可在无保存 silent 选择时跳过；有运行残留时脚本已改报 route，避免误跳过。若 saved silent_mode=1 但设备实际从未支持，主线程应调用 restore，让脚本明确返回无残留 ready 后完成，而不是单凭 unsupported+pending 判失败。
- 启用失败会撤销 enabled，避免 UI 报失败后后台延迟静音。重建尚未完成时只报 interrupted。watcher 自身被 SIGKILL/系统全进程清理后不保证自动复活；需要明确再次 disable 或下一次合法 boot。驱动完全挂死于不可中断 ioctl 也不承诺自愈；不能安全释放时还原报失败。
- 低频检查最坏有约30秒发现延迟；驱动重新打开可能再等一周期，不能宣称无静音间隙。未作真实长期休眠、驱动重建、耳机/蓝牙或恢复发声验收，仍需用户明确窗口。
- 新增 watcher/holder 的所有权模型适用于新进程；旧版现役 holder 无 PID 收据，仍由私有 socket 的原 restore 协议退出；不会扫描/终止模糊匹配进程。升级场景实际声音验证尚未执行。

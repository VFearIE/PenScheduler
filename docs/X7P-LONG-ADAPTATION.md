# X7P 长续航：无声模式适配

本次实机提供第一 compatible `rockchip,rk3562-y02-1-v10`，板型 `RK3562_Y02-1_V0`，Linux 5.10.160。并非根据商品名推断普通X7兼容。

只读确认：独立 `rockchipaw883xx` 声卡，MIXER控件 `aw_dev_0_switch`，ENUMERATED单值、两个枚举依次为Disable/Enable；包含HP/BT的Playback Path在另一张卡。

源码新增BOARD_X7_LONG（追加在现有编号之后，保留历史快照编号），按完整compatible匹配，复用独立功放控制。快照仍绑定独立板型、backend、card ID、完整control identity；不可借用普通X7的保存状态。匹配不唯一、枚举异常、相似未知板型继续拒绝，不回退到耳机共享路径。

验证：全部原ALSA模拟回归扩展为普通X7/P5/长续航三板型；新增普通X7快照不能用于长续航、相似未知compatible拒绝测试。严格编译和原生回归通过。

实机静音验证只执行disable：功放读回Disable、access含控件锁，状态blocked integrated；另一声卡Playback Path及boot_id不变。没有播放、调音量、restore或重启，没有将只读控件结果写成听测通过。原状态快照保留。设备当前扬声器保持禁用，后续只有用户明确关闭功能或完整还原才恢复原状态；不要在声音敏感环境自动恢复。

应用原版本为1.1.1，本轮只将控制脚本/路由二进制放入该应用数据目录进行专项验证。完整1.1.3构建、安装与开机持久化验收另记，未提前宣称已安装。休眠适配由独立精确固件profile完成。

## X7P长续航：系统休眠短租约结果

新增完整compatible和独立精确原厂三文件profile，追加profile索引2，原X7=0/P5=1不变。固件的input-event配置不同，不能复用普通X7配置；本次基线中配置头含静音1秒PCM播放启动段，但新helper只按字节审核，不执行该段或其他原脚本。匹配程序与数据分离，避免每个新增profile再硬编码i==0逻辑。

长续航39项保活回归通过：原31故障用例保留，增加本机精确匹配、配置/脚本改动拒绝、错误compatible/SoC拒绝及租约到期恢复。实机10秒assist租约：idle进程S→T→S，protected状态成立后到期回到idle；服务/看护退出，cleanup收据消失，mount表完全恢复，5份原厂文件hash和boot_id不变。没有长期user-on、重启、stock深睡调用、音频播放或扬声器恢复。

这是精确固件的短验证，不是所有长续航固件通用认证；蓝牙、耳机、长时间息屏及应用开机持久化仍待使用者验收。

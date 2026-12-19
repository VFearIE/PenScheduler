# 扬声器控制

在有道词典笔上打开独立 Falcon AMR。点「关闭扬声器」后，板载扬声器停止出声。点「恢复扬声器」后解除锁定并还原此前的播放路由。退出应用后，当前禁用状态继续有效。蓝牙设备沿用词典笔原有的配对和音频输出设置。

「开机自动关闭」默认关闭，只影响后续开机。打开后，每次启动到固件启动脚本阶段都会禁用板载扬声器。即使开着这项设置，也能在每次开机后手动恢复。卸载应用前，先关掉开机选项并恢复扬声器。

## 兼容设备

- RK3562 Orange V10，板级标识 `rockchip,rk3562-orange-v10`，Linux 5.10.160，Buildroot 2021.11 固件 `g9a6d10c0cf`。
- AArch64 / glibc 2.36。Falcon 逻辑屏幕由固件读取，实机为 960 × 266。应用 ID `8001840212600001`，启动页 `index`。
- 后端锁定 RK817 的 `Playback Path` 为 `OFF`。开机选项使用此固件的 `S99-auto-reboot` 启动入口。如果对应入口已由其他脚本占用，应用将显示开机设置不可用。

## 构建和安装

用 `powershell -ExecutionPolicy Bypass -File .\build-amr.ps1` 构建。脚本使用 Falcon CLI 1.0.32、Node 18 和 AArch64 Buildroot 工具链，在 `dist` 生成 AMR。

通过词典笔现有的 AMR 安装工具打开文件。使用 ADB 时，先返回原厂界面，再安装和启动。

从 0.1.1 起，应用会自动查找具有匹配的 Playback Path 控件的 RK817 声卡，允许声卡编号变化。匹配结果必须唯一。采用其他音频方案或不同 Falcon 原生 ABI 的型号需要单独适配。开机自动关闭仅在原 Orange V10 的已识别固件上提供。

```powershell
adb push .\dist\SpeakerControl-AArch64-0.1.2.amr /tmp/8001840212600001.0_1_2.amr
adb shell miniapp_cli install /tmp/8001840212600001.0_1_2.amr
adb shell miniapp_cli start 8001840212600001 --index
```

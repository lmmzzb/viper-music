# ViPER Music · 个人高音质跨平台音乐播放器（iPhone 优先版）

基于 **React Native (Expo SDK 58 + TypeScript)** 与 **纯 C++17 `float32` 音效管线 (`native-dsp`)** 打造的高音质个人听歌软件。

## 已实现核心能力

1. **iOS 原生音频引擎 + 实时 C++ DSP (`modules/viper-audio`)**
   - 基于 `AVAudioEngine` + `AVAudioSourceNode` + 无锁 SPSC 环形缓冲区 (`AudioRingBuffer.hpp`)，支持 MP3 / AAC / ALAC / WAV / **FLAC** 浮点解码与磁盘缓存。
   - 内置 10 段参量均衡器、ViPER Bass（自然/纯净+/低音炮）、ViPER Clarity（自然/OZone+/XHiFi）、VHE 空间环绕、电子管染色、`.irs`/`.wav` 卷积器（在 Apple 设备自动调用 `Accelerate/vDSP_conv` 硬件加速）与安全限幅器，并预留 `native-dsp/third_party/ViPERDSP` 子模块接入槽位。
   - 完整对接 iOS 后台播放 (`UIBackgroundModes: audio`)、锁屏封面进度控制 (`MPNowPlayingInfoCenter`)、蓝牙线控 (`MPRemoteCommandCenter`) 与外设切换自动换预设。
2. **自定义音源沙盒 + 自建后端接口**
   - 在 iOS 原生 `JavaScriptCore` (`JSContext`) 中运行隔离的 `lx-music` v2 兼容脚本 (`globalThis.lx`)。
   - 支持直接配置自建解析后端接口地址 (`/search`、`/link`、`/lyric`)，以及本地音频导入和 URL 直链试听。
3. **听歌与备份体系**
   - SQLite (`expo-sqlite`) 管理「我喜欢」、自建歌单、播放历史、自定义音效预设与 `.irs` 样本。
   - 支持 WebDAV 云端备份与恢复歌单、收藏和调音预设。

---

## 无 Mac 开发与 iPhone 自签使用指南

### 1. Windows 本地前端开发
```bash
npm start
```
> 若遇到 PowerShell 脚本策略限制，请在 CMD 中执行或使用 `cmd /c "npx expo start"`。

### 2. 使用 GitHub Actions 编译未签名 `.ipa`
1. 将本目录初始化并推送到你的 GitHub 仓库（支持私有仓库）。
2. 打开 GitHub 仓库的 **Actions** -> **Build iOS Unsigned IPA** -> **Run workflow**：
   - 日常调试界面/音源：选 `dev_client`（装一次后，之后在 Windows 跑 `npm start`，手机直接 Wi-Fi 热更新）。
   - 长期离线自用：选 `release`（内置 JS Bundle，脱离电脑独立运行）。
3. 构建完成后在 Artifacts 下载 `viper-music-*-unsigned.ipa`。

### 3. iPhone 端 SideStore 自签安装（无电脑 7 天无线续签）
1. 首次在 Windows 用 AltServer 给手机装好 **SideStore** 并生成配对文件。
2. 在 iPhone 下载上述 `.ipa` 文件，用 SideStore 打开并签名安装。
3. 之后每 7 天只需在手机上打开 SideStore 本地 VPN 开关点击 **Refresh All** 即可无线续签，本地歌单、缓存与 `.irs` 文件不会丢失。

### 4. 可选：接入原版逆向 `likelikeslike/ViPERDSP`
如需将内置 `ViperFloat32DSP-Core` 替换为完整 `ViPERDSP`（仅限个人自用，禁止商业与公开分发）：
```bash
git submodule add https://github.com/likelikeslike/ViPERDSP.git native-dsp/third_party/ViPERDSP
```
然后对照 `native-dsp/third_party/ViPERDSP/include/` 在 `native-dsp/src/ViperEngineWrapper.cpp` 中完成参数结构体映射即可。

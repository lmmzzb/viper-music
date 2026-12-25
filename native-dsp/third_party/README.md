# 第三方音效内核目录（`ViPERDSP` 子模块接入说明）

当前项目已在 `native-dsp/src/` 内置了一套纯 C++17 `float32` 高精度音效流水线（包含 RBJ 10 段均衡器、低音增强、高频清晰度、VHE 声场环绕、电子管染色、`.irs`/`.wav` 卷积器、安全限幅器与旁路 FFT 频谱），保证你在**未拉取任何外部子模块时即可直接通过 GitHub Actions 编译并出声使用**。

如果你希望替换为原汁原味的 `likelikeslike/ViPERDSP` 底层内核（仅限个人学习/自用，不可商业分发）：

1. 在项目根目录执行（确保你的 Git 能连接 GitHub）：
   ```bash
   git submodule add https://github.com/likelikeslike/ViPERDSP.git native-dsp/third_party/ViPERDSP
   ```
2. `native-dsp/CMakeLists.txt` 与 `modules/viper-audio/ios/ViperAudio.podspec` 会自动探测到 `third_party/ViPERDSP` 目录并定义 `HAS_VIPERDSP=1`。
3. 核对 `third_party/ViPERDSP/include/` 下的实际头文件，在 `native-dsp/src/ViperEngineWrapper.cpp` 的 `processPlanar()` 中完成具体参数结构体映射即可，**无需改动任何 Swift / Obj-C++ / TypeScript 代码**。

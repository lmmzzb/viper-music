#pragma once

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#ifdef __APPLE__
#include <Accelerate/Accelerate.h>
#endif

namespace viper {

/**
 * Loads .irs / .wav PCM impulse response files (16/24/32-bit PCM or IEEE float32)
 * and performs real-time stereo convolution with wet/dry mix and cross-channel blend.
 * Uses Apple vDSP_conv when compiled on iOS/macOS for hardware SIMD acceleration.
 */
class ConvolverEngine {
public:
  static constexpr size_t kMaxIrTaps = 8192;

  struct ImpulseKernel {
    std::vector<float> left;
    std::vector<float> right;
    uint32_t sampleRate = 48000;
    size_t tapCount = 0;
  };

  void prepare(double targetSampleRate) noexcept {
    targetSampleRate_ = targetSampleRate > 0.0 ? targetSampleRate : 48000.0;
    std::fill(historyL_.begin(), historyL_.end(), 0.0f);
    std::fill(historyR_.begin(), historyR_.end(), 0.0f);
  }

  void resetState() noexcept {
    std::fill(historyL_.begin(), historyL_.end(), 0.0f);
    std::fill(historyR_.begin(), historyR_.end(), 0.0f);
  }

  bool loadFromFile(const std::string& path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    if (!file.is_open()) return false;

    const std::streamsize size = file.tellg();
    if (size < 44) return false;
    file.seekg(0, std::ios::beg);

    std::vector<uint8_t> bytes(static_cast<size_t>(size));
    if (!file.read(reinterpret_cast<char*>(bytes.data()), size)) return false;

    auto readU16 = [&](size_t off) -> uint16_t {
      return static_cast<uint16_t>(bytes[off] | (bytes[off + 1] << 8));
    };
    auto readU32 = [&](size_t off) -> uint32_t {
      return static_cast<uint32_t>(bytes[off]) | (static_cast<uint32_t>(bytes[off + 1]) << 8) |
             (static_cast<uint32_t>(bytes[off + 2]) << 16) |
             (static_cast<uint32_t>(bytes[off + 3]) << 24);
    };

    if (std::memcmp(bytes.data(), "RIFF", 4) != 0 || std::memcmp(bytes.data() + 8, "WAVE", 4) != 0) {
      return false;
    }

    uint16_t audioFormat = 1;
    uint16_t numChannels = 1;
    uint32_t irSampleRate = 48000;
    uint16_t bitsPerSample = 16;
    size_t dataOffset = 0;
    size_t dataSize = 0;

    size_t pos = 12;
    while (pos + 8 <= bytes.size()) {
      const uint32_t chunkSize = readU32(pos + 4);
      if (std::memcmp(bytes.data() + pos, "fmt ", 4) == 0 && chunkSize >= 16 && pos + 8 + chunkSize <= bytes.size()) {
        audioFormat = readU16(pos + 8);
        numChannels = readU16(pos + 10);
        irSampleRate = readU32(pos + 12);
        bitsPerSample = readU16(pos + 22);
      } else if (std::memcmp(bytes.data() + pos, "data", 4) == 0) {
        dataOffset = pos + 8;
        dataSize = std::min<size_t>(chunkSize, bytes.size() - dataOffset);
        break;
      }
      pos += 8 + chunkSize + (chunkSize & 1u);
    }

    if (dataOffset == 0 || dataSize == 0 || numChannels == 0 || irSampleRate == 0) return false;
    const size_t bytesPerSample = bitsPerSample / 8;
    if (bytesPerSample == 0) return false;
    const size_t frameStride = bytesPerSample * numChannels;
    const size_t totalFrames = dataSize / frameStride;
    if (totalFrames == 0) return false;

    std::vector<float> rawL(totalFrames);
    std::vector<float> rawR(totalFrames);

    auto decodeSample = [&](size_t off) -> float {
      if (audioFormat == 3 && bitsPerSample == 32) {
        float v = 0.0f;
        std::memcpy(&v, bytes.data() + off, 4);
        return v;
      }
      if (bitsPerSample == 16) {
        int16_t s = static_cast<int16_t>(bytes[off] | (bytes[off + 1] << 8));
        return static_cast<float>(s) / 32768.0f;
      }
      if (bitsPerSample == 24) {
        int32_t v = (bytes[off]) | (bytes[off + 1] << 8) | (bytes[off + 2] << 16);
        if (v & 0x800000) v |= 0xFF000000;
        return static_cast<float>(v) / 8388608.0f;
      }
      if (bitsPerSample == 32 && audioFormat == 1) {
        int32_t v = static_cast<int32_t>(readU32(off));
        return static_cast<float>(v) / 2147483648.0f;
      }
      return 0.0f;
    };

    for (size_t i = 0; i < totalFrames; ++i) {
      const size_t base = dataOffset + i * frameStride;
      rawL[i] = decodeSample(base);
      rawR[i] = numChannels > 1 ? decodeSample(base + bytesPerSample) : rawL[i];
    }

    // Align IR sample rate to engine target sample rate via linear resampling
    const double ratio = targetSampleRate_ / static_cast<double>(irSampleRate);
    size_t resampledCount = static_cast<size_t>(std::round(totalFrames * ratio));
    resampledCount = std::clamp<size_t>(resampledCount, 1, kMaxIrTaps);

    auto kernel = std::make_shared<ImpulseKernel>();
    kernel->sampleRate = static_cast<uint32_t>(targetSampleRate_);
    kernel->tapCount = resampledCount;
    kernel->left.resize(resampledCount);
    kernel->right.resize(resampledCount);

    double energyL = 0.0, energyR = 0.0;
    for (size_t i = 0; i < resampledCount; ++i) {
      const double srcPos = static_cast<double>(i) / ratio;
      const size_t idx0 = std::min(static_cast<size_t>(srcPos), totalFrames - 1);
      const size_t idx1 = std::min(idx0 + 1, totalFrames - 1);
      const float frac = static_cast<float>(srcPos - static_cast<double>(idx0));
      const float l = rawL[idx0] + (rawL[idx1] - rawL[idx0]) * frac;
      const float r = rawR[idx0] + (rawR[idx1] - rawR[idx0]) * frac;
      kernel->left[i] = l;
      kernel->right[i] = r;
      energyL += static_cast<double>(l) * l;
      energyR += static_cast<double>(r) * r;
    }

    // Normalize IR RMS energy so loading arbitrary IRS files won't blow up volume
    const double normFactor = 1.0 / std::max(1.0, std::sqrt(std::max(energyL, energyR)));
    for (size_t i = 0; i < resampledCount; ++i) {
      kernel->left[i] = static_cast<float>(kernel->left[i] * normFactor);
      kernel->right[i] = static_cast<float>(kernel->right[i] * normFactor);
    }

    // Reverse taps once for vDSP_conv or keep forward for direct index correlation
    std::atomic_store(&activeKernel_, kernel);
    return true;
  }

  void unload() {
    std::atomic_store(&activeKernel_, std::shared_ptr<ImpulseKernel>{});
  }

  bool hasKernel() const noexcept {
    return std::atomic_load(&activeKernel_) != nullptr;
  }

  void processStereo(float* left, float* right, size_t frames, float wetMix, float crossChannel) noexcept {
    auto kernel = std::atomic_load(&activeKernel_);
    if (!kernel || kernel->tapCount == 0 || wetMix <= 0.001f) {
      return;
    }

    const size_t taps = kernel->tapCount;
    const size_t maxBlock = 4096;
    size_t offset = 0;

    while (offset < frames) {
      const size_t block = std::min(maxBlock, frames - offset);
      processBlock(left + offset, right + offset, block, *kernel, taps, wetMix, crossChannel);
      offset += block;
    }
  }

private:
  void processBlock(float* left, float* right, size_t block, const ImpulseKernel& kernel, size_t taps,
                    float wetMix, float crossChannel) noexcept {
    // Shift history + append current block into pre-allocated scratch buffers
    const size_t histLen = taps - 1;
    std::memmove(scratchInL_.data(), historyL_.data(), histLen * sizeof(float));
    std::memmove(scratchInR_.data(), historyR_.data(), histLen * sizeof(float));
    std::memcpy(scratchInL_.data() + histLen, left, block * sizeof(float));
    std::memcpy(scratchInR_.data() + histLen, right, block * sizeof(float));

    // Save tail for next block
    if (block >= histLen) {
      std::memcpy(historyL_.data(), left + (block - histLen), histLen * sizeof(float));
      std::memcpy(historyR_.data(), right + (block - histLen), histLen * sizeof(float));
    } else {
      std::memmove(historyL_.data(), scratchInL_.data() + block, histLen * sizeof(float));
      std::memmove(historyR_.data(), scratchInR_.data() + block, histLen * sizeof(float));
    }

#ifdef __APPLE__
    // vDSP_conv computes dot products; negative filter stride gives true causal convolution
    vDSP_conv(scratchInL_.data(), 1, kernel.left.data() + taps - 1, -1, scratchOutL_.data(), 1, block, taps);
    vDSP_conv(scratchInR_.data(), 1, kernel.right.data() + taps - 1, -1, scratchOutR_.data(), 1, block, taps);
#else
    for (size_t n = 0; n < block; ++n) {
      float sumL = 0.0f;
      float sumR = 0.0f;
      const float* inL = scratchInL_.data() + n + histLen;
      const float* inR = scratchInR_.data() + n + histLen;
      for (size_t k = 0; k < taps; ++k) {
        sumL += inL[-static_cast<std::ptrdiff_t>(k)] * kernel.left[k];
        sumR += inR[-static_cast<std::ptrdiff_t>(k)] * kernel.right[k];
      }
      scratchOutL_[n] = sumL;
      scratchOutR_[n] = sumR;
    }
#endif

    const float dryMix = 1.0f - wetMix;
    const float cross = std::clamp(crossChannel, 0.0f, 1.0f);
    for (size_t n = 0; n < block; ++n) {
      const float wL = scratchOutL_[n] * (1.0f - cross * 0.5f) + scratchOutR_[n] * (cross * 0.5f);
      const float wR = scratchOutR_[n] * (1.0f - cross * 0.5f) + scratchOutL_[n] * (cross * 0.5f);
      left[n] = left[n] * dryMix + wL * wetMix;
      right[n] = right[n] * dryMix + wR * wetMix;
    }
  }

  double targetSampleRate_ = 48000.0;
  std::shared_ptr<ImpulseKernel> activeKernel_;
  std::vector<float> historyL_ = std::vector<float>(kMaxIrTaps, 0.0f);
  std::vector<float> historyR_ = std::vector<float>(kMaxIrTaps, 0.0f);
  std::vector<float> scratchInL_ = std::vector<float>(kMaxIrTaps + 4096, 0.0f);
  std::vector<float> scratchInR_ = std::vector<float>(kMaxIrTaps + 4096, 0.0f);
  std::vector<float> scratchOutL_ = std::vector<float>(4096, 0.0f);
  std::vector<float> scratchOutR_ = std::vector<float>(4096, 0.0f);
};

}  // namespace viper

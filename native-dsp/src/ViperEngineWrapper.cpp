#include "ViperEngineWrapper.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace viper {

namespace {
constexpr std::array<double, ViperEngineWrapper::kNumEqBands> kEqCenterFreqs = {
    31.25, 62.5, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0};

inline float dbToLinear(float db) noexcept {
  return std::pow(10.0f, db / 20.0f);
}

inline float softClip(float x, float thresholdLinear) noexcept {
  const float absX = std::fabs(x);
  if (absX <= thresholdLinear) {
    return x;
  }
  const float sign = x >= 0.0f ? 1.0f : -1.0f;
  const float headroom = std::max(0.01f, 1.0f - thresholdLinear);
  const float excess = (absX - thresholdLinear) / headroom;
  return sign * (thresholdLinear + headroom * std::tanh(excess));
}
}  // namespace

ViperEngineWrapper::ViperEngineWrapper() {
  configs_[0] = DspConfig{};
  configs_[1] = DspConfig{};
  prepare(48000.0, 2);
}

const char* ViperEngineWrapper::engineBackendName() noexcept {
#ifdef HAS_VIPERDSP
  return "ViPERDSP+Wrapper";
#else
  return "ViperFloat32DSP-Core";
#endif
}

void ViperEngineWrapper::prepare(double sampleRate, int channels) {
  sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
  channels_ = std::clamp(channels, 1, 2);
  convolver_.prepare(sampleRate_);
  reset();
  const DspConfig cfg = configs_[activeConfigIdx_.load(std::memory_order_acquire)];
  updateFiltersForConfig(cfg);
}

void ViperEngineWrapper::reset() {
  for (int ch = 0; ch < 2; ++ch) {
    for (auto& f : eqFilters_[ch]) f.reset();
    bassFilters_[ch].reset();
    subFocusFilters_[ch].reset();
    clarityFilters_[ch].reset();
    presenceFilters_[ch].reset();
  }
  delayLineL_.fill(0.0f);
  delayLineR_.fill(0.0f);
  delayWritePos_ = 0;
  convolver_.resetState();
}

void ViperEngineWrapper::setConfig(const DspConfig& config) {
  const int cur = activeConfigIdx_.load(std::memory_order_acquire);
  const int next = 1 - cur;
  configs_[next] = config;
  activeConfigIdx_.store(next, std::memory_order_release);
  pendingVersion_.fetch_add(1, std::memory_order_release);
}

DspConfig ViperEngineWrapper::getConfig() const {
  const int cur = activeConfigIdx_.load(std::memory_order_acquire);
  return configs_[cur];
}

bool ViperEngineWrapper::loadIrsFile(const std::string& path) {
  return convolver_.loadFromFile(path);
}

void ViperEngineWrapper::unloadIrs() {
  convolver_.unload();
}

bool ViperEngineWrapper::hasIrsLoaded() const {
  return convolver_.hasKernel();
}

void ViperEngineWrapper::updateFiltersForConfig(const DspConfig& cfg) noexcept {
  for (int ch = 0; ch < 2; ++ch) {
    for (size_t b = 0; b < kNumEqBands; ++b) {
      eqFilters_[ch][b].configure(BiquadType::Peaking, sampleRate_, kEqCenterFreqs[b], 1.414,
                                  cfg.eqBandsDb[b]);
    }

    const double bassQ = cfg.bassMode == BassMode::Subwoofer ? 1.15 : 0.75;
    const double bassFreq = std::clamp<double>(cfg.bassFreqHz, 35.0, 160.0);
    bassFilters_[ch].configure(BiquadType::LowShelf, sampleRate_, bassFreq, bassQ, cfg.bassGainDb);
    subFocusFilters_[ch].configure(BiquadType::Peaking, sampleRate_, bassFreq * 0.78, 1.3,
                                   cfg.bassMode == BassMode::PurePlus ? cfg.bassGainDb * 0.35 : 0.0);

    const double clarityFreq = cfg.clarityMode == ClarityMode::XHiFi ? 6500.0 : 4800.0;
    const double clarityQ = cfg.clarityMode == ClarityMode::OzonePlus ? 0.9 : 0.707;
    clarityFilters_[ch].configure(BiquadType::HighShelf, sampleRate_, clarityFreq, clarityQ,
                                  cfg.clarityGainDb);
    presenceFilters_[ch].configure(BiquadType::Peaking, sampleRate_, 2900.0, 1.2,
                                   cfg.clarityMode == ClarityMode::Natural ? cfg.clarityGainDb * 0.3 : cfg.clarityGainDb * 0.45);
  }
}

void ViperEngineWrapper::processPlanar(float* const* channels, size_t numFrames) noexcept {
  if (channels == nullptr || numFrames == 0 || channels[0] == nullptr) {
    return;
  }

  const DspConfig& cfg = configs_[activeConfigIdx_.load(std::memory_order_acquire)];
  const uint64_t ver = pendingVersion_.load(std::memory_order_acquire);
  if (ver != appliedVersion_) {
    updateFiltersForConfig(cfg);
    appliedVersion_ = ver;
  }

  float* left = channels[0];
  float* right = (channels_ > 1 && channels[1] != nullptr) ? channels[1] : channels[0];
  const bool isStereo = (channels_ > 1 && channels[1] != nullptr);

  if (!cfg.enabled) {
    updateSpectrum(left, numFrames);
    return;
  }

  // 1. Pre-gain
  const float preGain = dbToLinear(std::clamp(cfg.preGainDb, -18.0f, 12.0f));
  if (std::fabs(preGain - 1.0f) > 0.0005f) {
    for (size_t i = 0; i < numFrames; ++i) {
      left[i] *= preGain;
      if (isStereo) right[i] *= preGain;
    }
  }

  // 2. Convolver (.irs / .wav)
  if (cfg.convolverEnabled && isStereo) {
    convolver_.processStereo(left, right, numFrames, cfg.convolverMix, cfg.convolverCrossChannel);
  }

  // 3. 10-band Peaking Equalizer
  if (cfg.eqEnabled) {
    for (size_t b = 0; b < kNumEqBands; ++b) {
      if (std::fabs(cfg.eqBandsDb[b]) > 0.05f) {
        eqFilters_[0][b].processInPlace(left, numFrames);
        if (isStereo) eqFilters_[1][b].processInPlace(right, numFrames);
      }
    }
  }

  // 4. ViPER Bass
  if (cfg.bassEnabled && std::fabs(cfg.bassGainDb) > 0.05f) {
    bassFilters_[0].processInPlace(left, numFrames);
    if (isStereo) bassFilters_[1].processInPlace(right, numFrames);
    if (cfg.bassMode == BassMode::PurePlus) {
      subFocusFilters_[0].processInPlace(left, numFrames);
      if (isStereo) subFocusFilters_[1].processInPlace(right, numFrames);
    } else if (cfg.bassMode == BassMode::Subwoofer) {
      // Subtle asymmetric sub-harmonic saturation for warm speaker feel
      for (size_t i = 0; i < numFrames; ++i) {
        left[i] += 0.035f * (left[i] * left[i]) * (left[i] >= 0.0f ? 1.0f : -1.0f);
        if (isStereo) {
          right[i] += 0.035f * (right[i] * right[i]) * (right[i] >= 0.0f ? 1.0f : -1.0f);
        }
      }
    }
  }

  // 5. ViPER Clarity
  if (cfg.clarityEnabled && std::fabs(cfg.clarityGainDb) > 0.05f) {
    clarityFilters_[0].processInPlace(left, numFrames);
    presenceFilters_[0].processInPlace(left, numFrames);
    if (isStereo) {
      clarityFilters_[1].processInPlace(right, numFrames);
      presenceFilters_[1].processInPlace(right, numFrames);
    }
  }

  // 6. Spatial VHE Headphone Surround+ & Mid-Side Width
  if (isStereo && (cfg.surroundEnabled || std::fabs(cfg.stereoWidth - 1.0f) > 0.01f)) {
    const float width = std::clamp(cfg.stereoWidth, 0.0f, 2.0f);
    const float vheMix = cfg.surroundEnabled ? std::clamp(cfg.surroundLevel, 1, 5) * 0.045f : 0.0f;
    const size_t delaySamples = std::min<size_t>(kMaxDelaySamples - 1,
                                                 static_cast<size_t>(sampleRate_ * 0.0085));  // ~8.5ms Haas crossfeed

    for (size_t i = 0; i < numFrames; ++i) {
      const float inL = left[i];
      const float inR = right[i];

      const float mid = 0.5f * (inL + inR);
      const float side = 0.5f * (inL - inR) * width;
      float outL = mid + side;
      float outR = mid - side;

      if (cfg.surroundEnabled) {
        delayLineL_[delayWritePos_] = outL;
        delayLineR_[delayWritePos_] = outR;
        const size_t readPos = (delayWritePos_ + kMaxDelaySamples - delaySamples) % kMaxDelaySamples;
        outL += delayLineR_[readPos] * vheMix - delayLineL_[readPos] * (vheMix * 0.35f);
        outR += delayLineL_[readPos] * vheMix - delayLineR_[readPos] * (vheMix * 0.35f);
        delayWritePos_ = (delayWritePos_ + 1) % kMaxDelaySamples;
      }

      left[i] = outL;
      right[i] = outR;
    }
  }

  // 7. Tube Simulator (Warm even+odd harmonic coloration)
  if (cfg.tubeEnabled && cfg.tubeDrive > 0.01f) {
    const float drive = 1.0f + std::clamp(cfg.tubeDrive, 0.0f, 1.0f) * 2.5f;
    const float invNorm = 1.0f / std::tanh(drive);
    const float blend = std::clamp(cfg.tubeDrive, 0.0f, 1.0f) * 0.45f;
    for (size_t i = 0; i < numFrames; ++i) {
      const float warmL = std::tanh(left[i] * drive + 0.04f * left[i] * left[i]) * invNorm;
      left[i] = left[i] * (1.0f - blend) + warmL * blend;
      if (isStereo) {
        const float warmR = std::tanh(right[i] * drive + 0.04f * right[i] * right[i]) * invNorm;
        right[i] = right[i] * (1.0f - blend) + warmR * blend;
      }
    }
  }

  // 8. Output Gain + Safety Soft-Knee Limiter
  const float outGain = dbToLinear(std::clamp(cfg.outputGainDb, -18.0f, 12.0f));
  const float limitLin = dbToLinear(std::clamp(cfg.limiterThresholdDb, -6.0f, -0.05f));
  for (size_t i = 0; i < numFrames; ++i) {
    left[i] = softClip(left[i] * outGain, limitLin);
    if (isStereo) {
      right[i] = softClip(right[i] * outGain, limitLin);
    }
  }

  // 9. Post-DSP FFT/energy spectrum snapshot for UI
  updateSpectrum(left, numFrames);
}

void ViperEngineWrapper::updateSpectrum(const float* monoMix, size_t numFrames) noexcept {
  const size_t n = std::min<size_t>(numFrames, monoScratch_.size());
  if (n < 32) return;
  std::memcpy(monoScratch_.data(), monoMix, n * sizeof(float));

  const int cur = activeSpectrumIdx_.load(std::memory_order_acquire);
  const int next = 1 - cur;
  auto& out = spectrumBufs_[next];
  const auto& prev = spectrumBufs_[cur];

  // Lightweight Goertzel-style 32-band logarithmic energy estimator (lock-free & fast)
  constexpr float kTwoPi = 6.28318530718f;
  for (size_t b = 0; b < kSpectrumBins; ++b) {
    const float normFreq = 0.015f * std::pow(1.13f, static_cast<float>(b));
    const float omega = std::min(normFreq * kTwoPi, 3.0f);
    const float coeff = 2.0f * std::cos(omega);
    float q0 = 0.0f, q1 = 0.0f, q2 = 0.0f;
    for (size_t i = 0; i < n; ++i) {
      q0 = coeff * q1 - q2 + monoScratch_[i];
      q2 = q1;
      q1 = q0;
    }
    const float mag2 = std::max(0.0f, q1 * q1 + q2 * q2 - q1 * q2 * coeff);
    const float rms = std::sqrt(mag2) / static_cast<float>(n);
    const float scaled = std::clamp(std::log1p(rms * 14.0f) / 1.8f, 0.0f, 1.0f);
    // Smooth temporal decay
    out[b] = prev[b] * 0.6f + scaled * 0.4f;
  }

  activeSpectrumIdx_.store(next, std::memory_order_release);
}

void ViperEngineWrapper::copySpectrumBins(float* outBins32) const noexcept {
  if (!outBins32) return;
  const int idx = activeSpectrumIdx_.load(std::memory_order_acquire);
  std::memcpy(outBins32, spectrumBufs_[idx].data(), kSpectrumBins * sizeof(float));
}

}  // namespace viper

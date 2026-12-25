#pragma once

#include "BiquadFilter.hpp"
#include "ConvolverEngine.hpp"

#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <string>

namespace viper {

enum class BassMode : int {
  Natural = 0,
  PurePlus = 1,
  Subwoofer = 2,
};

enum class ClarityMode : int {
  Natural = 0,
  OzonePlus = 1,
  XHiFi = 2,
};

struct DspConfig {
  bool enabled = true;
  float preGainDb = 0.0f;
  float outputGainDb = 0.0f;
  float limiterThresholdDb = -0.3f;

  bool eqEnabled = true;
  // 10 ISO bands: 31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000 Hz
  std::array<float, 10> eqBandsDb = {0.0f};

  bool bassEnabled = false;
  BassMode bassMode = BassMode::Natural;
  float bassFreqHz = 60.0f;
  float bassGainDb = 4.0f;

  bool clarityEnabled = false;
  ClarityMode clarityMode = ClarityMode::Natural;
  float clarityGainDb = 3.0f;

  bool surroundEnabled = false;
  int surroundLevel = 2;  // 1..5
  float stereoWidth = 1.0f;  // 0.0 (mono) .. 2.0 (wide)

  bool tubeEnabled = false;
  float tubeDrive = 0.25f;  // 0.0 .. 1.0

  bool convolverEnabled = false;
  float convolverMix = 0.55f;          // 0.0 .. 1.0
  float convolverCrossChannel = 0.15f; // 0.0 .. 1.0
};

/**
 * Thread-safe, zero-allocation audio thread DSP wrapper.
 * Supports built-in float32 ViPER-style DSP pipeline and optional drop-in ViPERDSP submodule.
 */
class ViperEngineWrapper {
public:
  static constexpr size_t kNumEqBands = 10;
  static constexpr size_t kSpectrumBins = 32;

  ViperEngineWrapper();

  void prepare(double sampleRate, int channels);
  void reset();

  // Thread-safe lock-free config update from UI/JS thread
  void setConfig(const DspConfig& config);
  DspConfig getConfig() const;

  bool loadIrsFile(const std::string& path);
  void unloadIrs();
  bool hasIrsLoaded() const;

  // Real-time audio thread processing: must NOT allocate or lock
  void processPlanar(float* const* channels, size_t numFrames) noexcept;

  // Lock-free snapshot of 32 magnitude spectrum bars [0.0 .. 1.0] for visualizer
  void copySpectrumBins(float* outBins32) const noexcept;

  static const char* engineBackendName() noexcept;

private:
  void updateFiltersForConfig(const DspConfig& cfg) noexcept;
  void updateSpectrum(const float* monoMix, size_t numFrames) noexcept;

  double sampleRate_ = 48000.0;
  int channels_ = 2;

  // Double-buffered config slot
  std::array<DspConfig, 2> configs_;
  std::atomic<int> activeConfigIdx_{0};
  uint64_t appliedVersion_ = 0;
  std::atomic<uint64_t> pendingVersion_{1};

  // Per-channel filter banks (stereo max 2 channels)
  std::array<std::array<BiquadFilter, kNumEqBands>, 2> eqFilters_;
  std::array<BiquadFilter, 2> bassFilters_;
  std::array<BiquadFilter, 2> subFocusFilters_;
  std::array<BiquadFilter, 2> clarityFilters_;
  std::array<BiquadFilter, 2> presenceFilters_;

  // Small stereo cross-delay line for VHE surround illusion (up to ~20ms at 192kHz)
  static constexpr size_t kMaxDelaySamples = 4096;
  std::array<float, kMaxDelaySamples> delayLineL_{};
  std::array<float, kMaxDelaySamples> delayLineR_{};
  size_t delayWritePos_ = 0;

  // Convolver
  ConvolverEngine convolver_;

  // Spectrum snapshot (double buffered)
  std::array<std::array<float, kSpectrumBins>, 2> spectrumBufs_{};
  std::atomic<int> activeSpectrumIdx_{0};
  std::array<float, 128> monoScratch_{};
};

}  // namespace viper

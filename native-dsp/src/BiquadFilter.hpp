#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>

namespace viper {

enum class BiquadType {
  Peaking,
  LowShelf,
  HighShelf,
  LowPass,
  HighPass,
};

/**
 * RBJ Audio EQ Cookbook second-order IIR filter for real-time float32 audio.
 */
class BiquadFilter {
public:
  void configure(BiquadType type, double sampleRate, double freqHz, double q, double gainDb) noexcept {
    if (sampleRate <= 0.0) return;
    const double clampedFreq = std::clamp(freqHz, 15.0, sampleRate * 0.45);
    const double clampedQ = std::max(0.1, q);
    const double a = std::pow(10.0, gainDb / 40.0);
    const double w0 = 2.0 * 3.14159265358979323846 * clampedFreq / sampleRate;
    const double cosW0 = std::cos(w0);
    const double sinW0 = std::sin(w0);
    const double alpha = sinW0 / (2.0 * clampedQ);

    double b0 = 1.0, b1 = 0.0, b2 = 0.0;
    double a0 = 1.0, a1 = 0.0, a2 = 0.0;

    switch (type) {
      case BiquadType::Peaking: {
        b0 = 1.0 + alpha * a;
        b1 = -2.0 * cosW0;
        b2 = 1.0 - alpha * a;
        a0 = 1.0 + alpha / a;
        a1 = -2.0 * cosW0;
        a2 = 1.0 - alpha / a;
        break;
      }
      case BiquadType::LowShelf: {
        const double sqrtA2Alpha = 2.0 * std::sqrt(a) * alpha;
        b0 = a * ((a + 1.0) - (a - 1.0) * cosW0 + sqrtA2Alpha);
        b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cosW0);
        b2 = a * ((a + 1.0) - (a - 1.0) * cosW0 - sqrtA2Alpha);
        a0 = (a + 1.0) + (a - 1.0) * cosW0 + sqrtA2Alpha;
        a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cosW0);
        a2 = (a + 1.0) + (a - 1.0) * cosW0 - sqrtA2Alpha;
        break;
      }
      case BiquadType::HighShelf: {
        const double sqrtA2Alpha = 2.0 * std::sqrt(a) * alpha;
        b0 = a * ((a + 1.0) + (a - 1.0) * cosW0 + sqrtA2Alpha);
        b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cosW0);
        b2 = a * ((a + 1.0) + (a - 1.0) * cosW0 - sqrtA2Alpha);
        a0 = (a + 1.0) - (a - 1.0) * cosW0 + sqrtA2Alpha;
        a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cosW0);
        a2 = (a + 1.0) - (a - 1.0) * cosW0 - sqrtA2Alpha;
        break;
      }
      case BiquadType::LowPass: {
        b0 = (1.0 - cosW0) * 0.5;
        b1 = 1.0 - cosW0;
        b2 = (1.0 - cosW0) * 0.5;
        a0 = 1.0 + alpha;
        a1 = -2.0 * cosW0;
        a2 = 1.0 - alpha;
        break;
      }
      case BiquadType::HighPass: {
        b0 = (1.0 + cosW0) * 0.5;
        b1 = -(1.0 + cosW0);
        b2 = (1.0 + cosW0) * 0.5;
        a0 = 1.0 + alpha;
        a1 = -2.0 * cosW0;
        a2 = 1.0 - alpha;
        break;
      }
    }

    const double invA0 = 1.0 / a0;
    b0_ = static_cast<float>(b0 * invA0);
    b1_ = static_cast<float>(b1 * invA0);
    b2_ = static_cast<float>(b2 * invA0);
    a1_ = static_cast<float>(a1 * invA0);
    a2_ = static_cast<float>(a2 * invA0);
  }

  void reset() noexcept {
    z1_ = 0.0f;
    z2_ = 0.0f;
  }

  inline float processSample(float x) noexcept {
    // Transposed Direct Form II for numerical stability in float32
    const float y = b0_ * x + z1_;
    z1_ = b1_ * x - a1_ * y + z2_;
    z2_ = b2_ * x - a2_ * y;
    return y;
  }

  void processInPlace(float* buffer, size_t frames) noexcept {
    for (size_t i = 0; i < frames; ++i) {
      buffer[i] = processSample(buffer[i]);
    }
  }

private:
  float b0_ = 1.0f, b1_ = 0.0f, b2_ = 0.0f;
  float a1_ = 0.0f, a2_ = 0.0f;
  float z1_ = 0.0f, z2_ = 0.0f;
};

}  // namespace viper

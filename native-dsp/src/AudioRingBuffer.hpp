#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstring>
#include <vector>

namespace viper {

/**
 * Lock-free Single-Producer Single-Consumer planar float32 ring buffer.
 * Producer (decoder thread) writes decoded PCM; Consumer (audio render thread) reads frames.
 * Zero dynamic allocation occurs inside writePlanar / readPlanar / clear.
 */
class AudioRingBuffer {
public:
  AudioRingBuffer(size_t capacityFrames, size_t channels)
      : channels_(std::max<size_t>(1, channels)),
        capacity_(std::max<size_t>(1024, capacityFrames)),
        data_(channels_ * capacity_, 0.0f) {}

  size_t channels() const noexcept { return channels_; }
  size_t capacity() const noexcept { return capacity_; }

  size_t availableRead() const noexcept {
    const size_t w = writeIndex_.load(std::memory_order_acquire);
    const size_t r = readIndex_.load(std::memory_order_relaxed);
    return w >= r ? (w - r) : (capacity_ - r + w);
  }

  size_t availableWrite() const noexcept {
    const size_t w = writeIndex_.load(std::memory_order_relaxed);
    const size_t r = readIndex_.load(std::memory_order_acquire);
    // Keep 1 slot sentinel to distinguish full vs empty
    const size_t used = w >= r ? (w - r) : (capacity_ - r + w);
    return capacity_ - 1 - used;
  }

  void clear() noexcept {
    // Only reset read to write; safe when producer is paused or via flush flag
    const size_t w = writeIndex_.load(std::memory_order_acquire);
    readIndex_.store(w, std::memory_order_release);
  }

  void hardReset() noexcept {
    readIndex_.store(0, std::memory_order_release);
    writeIndex_.store(0, std::memory_order_release);
  }

  size_t writePlanar(const float* const* inputs, size_t frameCount) noexcept {
    const size_t writable = std::min(frameCount, availableWrite());
    if (writable == 0 || inputs == nullptr) {
      return 0;
    }

    const size_t w = writeIndex_.load(std::memory_order_relaxed);
    const size_t firstPart = std::min(writable, capacity_ - w);
    const size_t secondPart = writable - firstPart;

    for (size_t ch = 0; ch < channels_; ++ch) {
      float* dst = data_.data() + ch * capacity_;
      const float* src = inputs[ch] ? inputs[ch] : inputs[0];
      std::memcpy(dst + w, src, firstPart * sizeof(float));
      if (secondPart > 0) {
        std::memcpy(dst, src + firstPart, secondPart * sizeof(float));
      }
    }

    writeIndex_.store((w + writable) % capacity_, std::memory_order_release);
    return writable;
  }

  size_t readPlanar(float* const* outputs, size_t frameCount) noexcept {
    const size_t readable = std::min(frameCount, availableRead());
    if (outputs == nullptr) {
      return 0;
    }

    const size_t r = readIndex_.load(std::memory_order_relaxed);
    const size_t firstPart = std::min(readable, capacity_ - r);
    const size_t secondPart = readable - firstPart;

    for (size_t ch = 0; ch < channels_; ++ch) {
      if (!outputs[ch]) continue;
      const float* src = data_.data() + ch * capacity_;
      if (readable > 0) {
        std::memcpy(outputs[ch], src + r, firstPart * sizeof(float));
        if (secondPart > 0) {
          std::memcpy(outputs[ch] + firstPart, src, secondPart * sizeof(float));
        }
      }
      if (readable < frameCount) {
        std::memset(outputs[ch] + readable, 0, (frameCount - readable) * sizeof(float));
      }
    }

    if (readable > 0) {
      readIndex_.store((r + readable) % capacity_, std::memory_order_release);
    }
    return readable;
  }

private:
  size_t channels_;
  size_t capacity_;
  std::vector<float> data_;
  alignas(64) std::atomic<size_t> writeIndex_{0};
  alignas(64) std::atomic<size_t> readIndex_{0};
};

}  // namespace viper

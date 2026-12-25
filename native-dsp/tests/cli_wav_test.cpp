#include "ViperEngineWrapper.hpp"

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

namespace {
bool readWav(const std::string& path, uint32_t& sampleRate, uint16_t& channels,
             std::vector<float>& left, std::vector<float>& right) {
  std::ifstream in(path, std::ios::binary | std::ios::ate);
  if (!in) return false;
  auto size = in.tellg();
  if (size < 44) return false;
  in.seekg(0);
  std::vector<uint8_t> buf(static_cast<size_t>(size));
  in.read(reinterpret_cast<char*>(buf.data()), size);

  auto u16 = [&](size_t o) -> uint16_t { return buf[o] | (buf[o + 1] << 8); };
  auto u32 = [&](size_t o) -> uint32_t {
    return buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24);
  };

  if (std::memcmp(buf.data(), "RIFF", 4) != 0) return false;
  channels = u16(22);
  sampleRate = u32(24);
  const uint16_t bits = u16(34);
  size_t pos = 12;
  while (pos + 8 <= buf.size()) {
    uint32_t sz = u32(pos + 4);
    if (std::memcmp(buf.data() + pos, "data", 4) == 0) {
      size_t off = pos + 8;
      size_t frames = sz / ((bits / 8) * channels);
      left.resize(frames);
      right.resize(frames);
      for (size_t i = 0; i < frames; ++i) {
        for (uint16_t ch = 0; ch < channels; ++ch) {
          size_t sOff = off + (i * channels + ch) * (bits / 8);
          float val = 0.0f;
          if (bits == 16) {
            int16_t s = static_cast<int16_t>(u16(sOff));
            val = static_cast<float>(s) / 32768.0f;
          }
          if (ch == 0) left[i] = val;
          if (ch == 1) right[i] = val;
        }
        if (channels == 1) right[i] = left[i];
      }
      return true;
    }
    pos += 8 + sz;
  }
  return false;
}

bool writeWav16(const std::string& path, uint32_t sampleRate, uint16_t channels,
                const std::vector<float>& left, const std::vector<float>& right) {
  std::ofstream out(path, std::ios::binary);
  if (!out) return false;
  uint32_t frames = static_cast<uint32_t>(left.size());
  uint32_t dataSize = frames * channels * 2;
  uint32_t riffSize = 36 + dataSize;

  auto w16 = [&](uint16_t v) { out.write(reinterpret_cast<const char*>(&v), 2); };
  auto w32 = [&](uint32_t v) { out.write(reinterpret_cast<const char*>(&v), 4); };

  out.write("RIFF", 4);
  w32(riffSize);
  out.write("WAVEfmt ", 4);
  w32(16);
  w16(1);
  w16(channels);
  w32(sampleRate);
  w32(sampleRate * channels * 2);
  w16(channels * 2);
  w16(16);
  out.write("data", 4);
  w32(dataSize);

  for (uint32_t i = 0; i < frames; ++i) {
    float l = std::clamp(left[i], -1.0f, 1.0f);
    int16_t sL = static_cast<int16_t>(l * 32767.0f);
    w16(static_cast<uint16_t>(sL));
    if (channels > 1) {
      float r = std::clamp(right[i], -1.0f, 1.0f);
      int16_t sR = static_cast<int16_t>(r * 32767.0f);
      w16(static_cast<uint16_t>(sR));
    }
  }
  return true;
}
}  // namespace

int main(int argc, char** argv) {
  if (argc < 3) {
    std::cout << "Usage: cli_wav_test <input.wav> <output.wav> [optional_impulse.irs]\n";
    return 1;
  }

  uint32_t sampleRate = 48000;
  uint16_t channels = 2;
  std::vector<float> left, right;
  if (!readWav(argv[1], sampleRate, channels, left, right)) {
    std::cerr << "Failed to read input WAV: " << argv[1] << "\n";
    return 2;
  }

  viper::ViperEngineWrapper dsp;
  dsp.prepare(sampleRate, channels);

  viper::DspConfig cfg;
  cfg.enabled = true;
  cfg.bassEnabled = true;
  cfg.bassMode = viper::BassMode::PurePlus;
  cfg.bassGainDb = 5.0f;
  cfg.clarityEnabled = true;
  cfg.clarityMode = viper::ClarityMode::OzonePlus;
  cfg.clarityGainDb = 3.5f;
  cfg.surroundEnabled = true;
  cfg.surroundLevel = 2;
  cfg.tubeEnabled = true;
  cfg.tubeDrive = 0.3f;

  if (argc >= 4) {
    if (dsp.loadIrsFile(argv[3])) {
      cfg.convolverEnabled = true;
      cfg.convolverMix = 0.5f;
      std::cout << "Loaded IRS: " << argv[3] << "\n";
    }
  }
  dsp.setConfig(cfg);

  constexpr size_t kBlock = 512;
  for (size_t i = 0; i < left.size(); i += kBlock) {
    size_t n = std::min(kBlock, left.size() - i);
    float* ptrs[2] = {left.data() + i, right.data() + i};
    dsp.processPlanar(ptrs, n);
  }

  if (!writeWav16(argv[2], sampleRate, channels, left, right)) {
    std::cerr << "Failed to write output WAV: " << argv[2] << "\n";
    return 3;
  }

  std::cout << "Processed with backend [" << viper::ViperEngineWrapper::engineBackendName()
            << "] -> " << argv[2] << "\n";
  return 0;
}

#import "ViperDSPBridge.h"
#include "AudioRingBuffer.hpp"
#include "ViperEngineWrapper.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstring>
#include <memory>
#include <string>

@implementation ViperDSPBridge {
  std::unique_ptr<viper::AudioRingBuffer> _ringBuffer;
  std::unique_ptr<viper::ViperEngineWrapper> _dspEngine;
  std::atomic<int64_t> _playedFrames;
  double _sampleRate;
  int _channels;
}

- (instancetype)initWithSampleRate:(double)sampleRate channels:(int)channels {
  self = [super init];
  if (self) {
    _playedFrames.store(0, std::memory_order_relaxed);
    _sampleRate = sampleRate > 0 ? sampleRate : 48000.0;
    _channels = std::clamp(channels, 1, 2);
    // ~4 seconds capacity ring buffer for smooth playback without jitter
    size_t capacityFrames = static_cast<size_t>(_sampleRate * 4.0);
    _ringBuffer = std::make_unique<viper::AudioRingBuffer>(capacityFrames, static_cast<size_t>(_channels));
    _dspEngine = std::make_unique<viper::ViperEngineWrapper>();
    _dspEngine->prepare(_sampleRate, _channels);
  }
  return self;
}

- (void)prepareWithSampleRate:(double)sampleRate channels:(int)channels {
  double safeRate = sampleRate > 0 ? sampleRate : 48000.0;
  int safeCh = std::clamp(channels, 1, 2);
  if (std::abs(safeRate - _sampleRate) > 1.0 || safeCh != _channels) {
    _sampleRate = safeRate;
    _channels = safeCh;
    size_t capacityFrames = static_cast<size_t>(_sampleRate * 4.0);
    _ringBuffer = std::make_unique<viper::AudioRingBuffer>(capacityFrames, static_cast<size_t>(_channels));
  } else {
    _ringBuffer->hardReset();
  }
  _dspEngine->prepare(_sampleRate, _channels);
}

- (void)resetEngine {
  if (_dspEngine) {
    _dspEngine->reset();
  }
}

- (void)clearRingBuffer {
  if (_ringBuffer) {
    _ringBuffer->clear();
  }
}

- (NSUInteger)availableFrames {
  return _ringBuffer ? static_cast<NSUInteger>(_ringBuffer->availableRead()) : 0;
}

- (NSUInteger)freeFrames {
  return _ringBuffer ? static_cast<NSUInteger>(_ringBuffer->availableWrite()) : 0;
}

- (void)setPlayedFrameOffset:(int64_t)frameOffset {
  _playedFrames.store(frameOffset, std::memory_order_release);
}

- (int64_t)playedFrames {
  return _playedFrames.load(std::memory_order_acquire);
}

- (NSUInteger)writePCMBuffer:(AVAudioPCMBuffer *)buffer {
  if (!_ringBuffer || !buffer || !buffer.floatChannelData || buffer.frameLength == 0) {
    return 0;
  }
  const float *const *channelData = buffer.floatChannelData;
  const float *ptrs[2] = {
      channelData[0],
      buffer.format.channelCount > 1 ? channelData[1] : channelData[0],
  };
  return static_cast<NSUInteger>(_ringBuffer->writePlanar(ptrs, static_cast<size_t>(buffer.frameLength)));
}

- (NSUInteger)renderIntoAudioBufferList:(AudioBufferList *)bufferList
                             frameCount:(AVAudioFrameCount)frameCount {
  if (!bufferList || bufferList->mNumberBuffers == 0 || frameCount == 0) {
    return 0;
  }

  float *outPtrs[2] = {nullptr, nullptr};
  UInt32 numBufs = bufferList->mNumberBuffers;
  outPtrs[0] = static_cast<float *>(bufferList->mBuffers[0].mData);
  outPtrs[1] = numBufs > 1 ? static_cast<float *>(bufferList->mBuffers[1].mData) : nullptr;

  NSUInteger read = 0;
  if (_ringBuffer) {
    read = static_cast<NSUInteger>(_ringBuffer->readPlanar(outPtrs, static_cast<size_t>(frameCount)));
  } else {
    for (UInt32 i = 0; i < numBufs; ++i) {
      if (bufferList->mBuffers[i].mData) {
        std::memset(bufferList->mBuffers[i].mData, 0, frameCount * sizeof(float));
      }
    }
  }

  if (_dspEngine && read > 0) {
    _dspEngine->processPlanar(outPtrs, static_cast<size_t>(frameCount));
    _playedFrames.fetch_add(static_cast<int64_t>(read), std::memory_order_relaxed);
  }
  return read;
}

- (BOOL)applyDspConfigJson:(NSString *)jsonString {
  if (!_dspEngine || !jsonString) return NO;
  NSData *data = [jsonString dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return NO;

  NSError *err = nil;
  id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:&err];
  if (err || ![obj isKindOfClass:[NSDictionary class]]) {
    return NO;
  }

  NSDictionary *dict = (NSDictionary *)obj;
  viper::DspConfig cfg;

  auto getBool = [&](NSString *key, bool fallback) -> bool {
    id val = dict[key];
    return [val respondsToSelector:@selector(boolValue)] ? [val boolValue] : fallback;
  };
  auto getFloat = [&](NSString *key, float fallback) -> float {
    id val = dict[key];
    return [val respondsToSelector:@selector(floatValue)] ? [val floatValue] : fallback;
  };
  auto getInt = [&](NSString *key, int fallback) -> int {
    id val = dict[key];
    return [val respondsToSelector:@selector(intValue)] ? [val intValue] : fallback;
  };

  cfg.enabled = getBool(@"enabled", true);
  cfg.preGainDb = getFloat(@"preGainDb", 0.0f);
  cfg.outputGainDb = getFloat(@"outputGainDb", 0.0f);
  cfg.limiterThresholdDb = getFloat(@"limiterThresholdDb", -0.3f);

  cfg.eqEnabled = getBool(@"eqEnabled", true);
  id bandsObj = dict[@"eqBandsDb"];
  if ([bandsObj isKindOfClass:[NSArray class]]) {
    NSArray *arr = (NSArray *)bandsObj;
    for (NSUInteger i = 0; i < std::min<NSUInteger>(arr.count, 10); ++i) {
      id item = arr[i];
      if ([item respondsToSelector:@selector(floatValue)]) {
        cfg.eqBandsDb[i] = std::clamp([item floatValue], -12.0f, 12.0f);
      }
    }
  }

  cfg.bassEnabled = getBool(@"bassEnabled", false);
  cfg.bassMode = static_cast<viper::BassMode>(std::clamp(getInt(@"bassMode", 0), 0, 2));
  cfg.bassFreqHz = getFloat(@"bassFreqHz", 60.0f);
  cfg.bassGainDb = getFloat(@"bassGainDb", 4.0f);

  cfg.clarityEnabled = getBool(@"clarityEnabled", false);
  cfg.clarityMode = static_cast<viper::ClarityMode>(std::clamp(getInt(@"clarityMode", 0), 0, 2));
  cfg.clarityGainDb = getFloat(@"clarityGainDb", 3.0f);

  cfg.surroundEnabled = getBool(@"surroundEnabled", false);
  cfg.surroundLevel = std::clamp(getInt(@"surroundLevel", 2), 1, 5);
  cfg.stereoWidth = std::clamp(getFloat(@"stereoWidth", 1.0f), 0.0f, 2.0f);

  cfg.tubeEnabled = getBool(@"tubeEnabled", false);
  cfg.tubeDrive = std::clamp(getFloat(@"tubeDrive", 0.25f), 0.0f, 1.0f);

  cfg.convolverEnabled = getBool(@"convolverEnabled", false);
  cfg.convolverMix = std::clamp(getFloat(@"convolverMix", 0.55f), 0.0f, 1.0f);
  cfg.convolverCrossChannel = std::clamp(getFloat(@"convolverCrossChannel", 0.15f), 0.0f, 1.0f);

  _dspEngine->setConfig(cfg);
  return YES;
}

- (BOOL)loadIrsFileAtPath:(NSString *)path {
  if (!_dspEngine || !path) return NO;
  NSString *cleanPath = [path hasPrefix:@"file://"] ? [[NSURL URLWithString:path] path] : path;
  const char *utf8 = cleanPath ? [cleanPath UTF8String] : nullptr;
  if (!utf8) return NO;
  return _dspEngine->loadIrsFile(std::string(utf8)) ? YES : NO;
}

- (void)unloadIrs {
  if (_dspEngine) {
    _dspEngine->unloadIrs();
  }
}

- (BOOL)hasIrsLoaded {
  return _dspEngine && _dspEngine->hasIrsLoaded() ? YES : NO;
}

- (NSArray<NSNumber *> *)copySpectrumBins {
  std::array<float, viper::ViperEngineWrapper::kSpectrumBins> bins{};
  if (_dspEngine) {
    _dspEngine->copySpectrumBins(bins.data());
  }
  NSMutableArray<NSNumber *> *result = [NSMutableArray arrayWithCapacity:bins.size()];
  for (float val : bins) {
    [result addObject:@(val)];
  }
  return result;
}

- (NSString *)engineBackendName {
  return [NSString stringWithUTF8String:viper::ViperEngineWrapper::engineBackendName()];
}

@end

#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface ViperDSPBridge : NSObject

- (instancetype)initWithSampleRate:(double)sampleRate channels:(int)channels;
- (void)prepareWithSampleRate:(double)sampleRate channels:(int)channels;
- (void)resetEngine;
- (void)clearRingBuffer;

- (NSUInteger)availableFrames;
- (NSUInteger)freeFrames;
- (void)setPlayedFrameOffset:(int64_t)frameOffset;
- (int64_t)playedFrames;

- (NSUInteger)writePCMBuffer:(AVAudioPCMBuffer *)buffer;
- (NSUInteger)renderIntoAudioBufferList:(AudioBufferList *)bufferList
                             frameCount:(AVAudioFrameCount)frameCount;

- (BOOL)applyDspConfigJson:(NSString *)jsonString;
- (BOOL)loadIrsFileAtPath:(NSString *)path;
- (void)unloadIrs;
- (BOOL)hasIrsLoaded;
- (NSArray<NSNumber *> *)copySpectrumBins;
- (NSString *)engineBackendName;

@end

NS_ASSUME_NONNULL_END

export type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export type AudioRouteType = 'speaker' | 'wired' | 'bluetooth' | 'other';

export interface AudioRouteInfo {
  routeType: AudioRouteType;
  deviceName: string;
  sampleRate: number;
}

export interface DspConfigPayload {
  enabled: boolean;
  preGainDb: number;
  outputGainDb: number;
  limiterThresholdDb: number;
  eqEnabled: boolean;
  eqBandsDb: number[]; // length 10: 31..16k Hz
  bassEnabled: boolean;
  bassMode: 0 | 1 | 2; // 0 Natural, 1 Pure+, 2 Subwoofer
  bassFreqHz: number;
  bassGainDb: number;
  clarityEnabled: boolean;
  clarityMode: 0 | 1 | 2; // 0 Natural, 1 OZone+, 2 XHiFi
  clarityGainDb: number;
  surroundEnabled: boolean;
  surroundLevel: number; // 1..5
  stereoWidth: number; // 0..2
  tubeEnabled: boolean;
  tubeDrive: number; // 0..1
  convolverEnabled: boolean;
  convolverMix: number; // 0..1
  convolverCrossChannel: number; // 0..1
}

export interface LoadAndPlayOptions {
  url: string;
  headers?: Record<string, string>;
  cacheKey?: string;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  durationMs?: number;
  startMs?: number;
}

export type ViperAudioEvents = {
  onPlaybackState: (event: { state: PlaybackState }) => void;
  onProgress: (event: { positionMs: number; durationMs: number; bufferedRatio: number }) => void;
  onTrackEnded: () => void;
  onRouteChanged: (event: AudioRouteInfo) => void;
  onRemoteCommand: (event: { command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' }) => void;
  onError: (event: { code: string; message: string }) => void;
};

export type LxSandboxEvents = {
  onSandboxLog: (event: { scriptId: string; message: string }) => void;
};

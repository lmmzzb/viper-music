import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ViperAudio } from '../../modules/viper-audio/src';
import { Palette } from '@/constants/theme';
import { usePlayerStore } from '@/stores/usePlayerStore';

const BAR_COUNT = 24;
const IDLE_BINS = new Array<number>(BAR_COUNT).fill(0.06);

export function SpectrumVisualizer({ height = 42 }: { height?: number }) {
  const playbackState = usePlayerStore((s) => s.playbackState);
  const [bins, setBins] = useState<number[]>(IDLE_BINS);

  useEffect(() => {
    if (playbackState !== 'playing') {
      return;
    }

    const timer = setInterval(() => {
      const raw = ViperAudio.getSpectrumBins();
      if (raw && raw.length > 0 && raw.some((v) => v > 0.001)) {
        setBins(raw.slice(0, BAR_COUNT));
      } else {
        setBins((prev) =>
          prev.map((_, idx) => 0.14 + Math.abs(Math.sin(Date.now() / 220 + idx * 0.45)) * 0.42)
        );
      }
    }, 65);

    return () => clearInterval(timer);
  }, [playbackState]);

  const displayBins = playbackState === 'playing' ? bins : IDLE_BINS;

  return (
    <View style={[styles.container, { height }]}>
      {displayBins.map((val, i) => {
        const barH = Math.max(4, Math.min(height, val * height));
        const color = i < BAR_COUNT / 2 ? Palette.accent : Palette.cyan;
        return (
          <View
            key={i}
            style={[
              styles.bar,
              {
                height: barH,
                backgroundColor: color,
                opacity: 0.35 + val * 0.65,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 3,
    paddingHorizontal: 4,
  },
  bar: {
    flex: 1,
    borderRadius: 2,
  },
});

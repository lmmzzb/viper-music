import React, { useMemo, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';

import { Palette } from '@/constants/theme';

interface HorizontalSliderProps {
  label?: string;
  valueText?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  accentColor?: string;
  onChange: (val: number) => void;
}

export function HorizontalSlider({
  label,
  valueText,
  value,
  min,
  max,
  step = 0.1,
  disabled = false,
  accentColor = Palette.accent,
  onChange,
}: HorizontalSliderProps) {
  const [width, setWidth] = useState(200);

  const panResponder = useMemo(() => {
    const clampAndSnap = (ratio: number) => {
      const r = Math.max(0, Math.min(1, ratio));
      const raw = min + r * (max - min);
      const snapped = Math.round(raw / step) * step;
      const fixed = Number(snapped.toFixed(3));
      return Math.max(min, Math.min(max, fixed));
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => !disabled,
      onMoveShouldSetPanResponder: () => !disabled,
      onPanResponderGrant: (evt) => {
        if (disabled) return;
        onChange(clampAndSnap(evt.nativeEvent.locationX / Math.max(1, width)));
      },
      onPanResponderMove: (evt) => {
        if (disabled) return;
        onChange(clampAndSnap(evt.nativeEvent.locationX / Math.max(1, width)));
      },
    });
  }, [disabled, max, min, onChange, step, width]);

  const pct = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;

  return (
    <View style={[styles.hContainer, disabled && styles.disabled]}>
      {(label || valueText) && (
        <View style={styles.hHeader}>
          <Text style={styles.hLabel}>{label}</Text>
          <Text style={[styles.hValue, { color: accentColor }]}>{valueText}</Text>
        </View>
      )}
      <View
        style={styles.hTouchArea}
        onLayout={(e) => {
          setWidth(e.nativeEvent.layout.width);
        }}
        {...panResponder.panHandlers}>
        <View style={styles.hTrackBg}>
          <View style={[styles.hTrackFill, { width: `${pct * 100}%`, backgroundColor: accentColor }]} />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.hThumb,
            {
              left: Math.max(0, Math.min(width - 16, pct * width - 8)),
              borderColor: accentColor,
            },
          ]}
        />
      </View>
    </View>
  );
}

interface VerticalFaderProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  height?: number;
  disabled?: boolean;
  onChange: (val: number) => void;
}

export function VerticalFader({
  label,
  value,
  min = -12,
  max = 12,
  height = 128,
  disabled = false,
  onChange,
}: VerticalFaderProps) {
  const panResponder = useMemo(() => {
    const clampAndSnap = (y: number) => {
      const ratio = 1 - Math.max(0, Math.min(1, y / height));
      const raw = min + ratio * (max - min);
      return Math.max(min, Math.min(max, Math.round(raw * 2) / 2));
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => !disabled,
      onMoveShouldSetPanResponder: () => !disabled,
      onPanResponderGrant: (evt) => {
        if (!disabled) onChange(clampAndSnap(evt.nativeEvent.locationY));
      },
      onPanResponderMove: (evt) => {
        if (!disabled) onChange(clampAndSnap(evt.nativeEvent.locationY));
      },
    });
  }, [disabled, height, max, min, onChange]);

  const norm = (value - min) / (max - min);
  const thumbTop = (1 - norm) * (height - 14);
  const midY = height / 2;
  const fillTop = value >= 0 ? thumbTop + 7 : midY;
  const fillHeight = Math.abs(midY - (thumbTop + 7));

  return (
    <View style={[styles.vCol, disabled && styles.disabled]}>
      <Text style={styles.vVal}>{value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1)}</Text>
      <View style={[styles.vTouch, { height }]} {...panResponder.panHandlers}>
        <View style={styles.vRail} />
        <View style={styles.vMidTick} />
        <View
          pointerEvents="none"
          style={[
            styles.vFill,
            {
              top: fillTop,
              height: fillHeight,
              backgroundColor: value >= 0 ? Palette.accent : Palette.cyan,
            },
          ]}
        />
        <View pointerEvents="none" style={[styles.vKnob, { top: thumbTop }]} />
      </View>
      <Text style={styles.vLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  disabled: { opacity: 0.45 },
  hContainer: { gap: 4 },
  hHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  hLabel: { color: Palette.textSecondary, fontSize: 13 },
  hValue: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hTouchArea: { height: 30, justifyContent: 'center', position: 'relative' },
  hTrackBg: {
    height: 4,
    borderRadius: 2,
    backgroundColor: Palette.border,
    overflow: 'hidden',
  },
  hTrackFill: { height: 4, borderRadius: 2 },
  hThumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: Palette.bg,
    borderWidth: 2.5,
  },
  vCol: { flex: 1, alignItems: 'center', gap: 6 },
  vVal: { color: Palette.textSecondary, fontSize: 10, fontVariant: ['tabular-nums'] },
  vTouch: { width: '100%', alignItems: 'center', justifyContent: 'center', position: 'relative' },
  vRail: { width: 3, height: '100%', backgroundColor: Palette.border, borderRadius: 2 },
  vMidTick: {
    position: 'absolute',
    width: 10,
    height: 1,
    backgroundColor: Palette.textMuted,
    top: '50%',
  },
  vFill: { position: 'absolute', width: 3, borderRadius: 2 },
  vKnob: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: Palette.text,
    borderWidth: 2,
    borderColor: Palette.accent,
  },
  vLabel: { color: Palette.textMuted, fontSize: 10, fontWeight: '600' },
});

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { Palette } from '@/constants/theme';
import { EQ_BAND_LABELS } from '@/core/dsp/presets';
import { VerticalFader } from './DspSlider';

interface EqCurveEditorProps {
  bands: number[];
  enabled: boolean;
  onChangeBand: (index: number, value: number) => void;
}

export function EqCurveEditor({ bands, enabled, onChangeBand }: EqCurveEditorProps) {
  const [width, setWidth] = useState(320);
  const svgHeight = 86;
  const padX = 14;
  const padY = 12;

  const points = bands.map((db, idx) => {
    const x = padX + (idx / (bands.length - 1)) * Math.max(10, width - padX * 2);
    const norm = (12 - Math.max(-12, Math.min(12, db))) / 24;
    const y = padY + norm * (svgHeight - padY * 2);
    return { x, y };
  });

  let curvePath = '';
  if (points.length > 0) {
    curvePath = `M ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const midX = (p0.x + p1.x) / 2;
      curvePath += ` C ${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`;
    }
  }

  const areaPath =
    points.length > 0
      ? `${curvePath} L ${points[points.length - 1].x} ${svgHeight} L ${points[0].x} ${svgHeight} Z`
      : '';

  return (
    <View style={styles.wrap}>
      <View
        style={styles.curveBox}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <Svg width={width} height={svgHeight}>
          <Defs>
            <LinearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={Palette.accent} stopOpacity={enabled ? 0.35 : 0.1} />
              <Stop offset="1" stopColor={Palette.accent} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Line
            x1={padX}
            y1={svgHeight / 2}
            x2={width - padX}
            y2={svgHeight / 2}
            stroke={Palette.border}
            strokeDasharray="4 4"
            strokeWidth={1}
          />
          {areaPath ? <Path d={areaPath} fill="url(#eqGrad)" /> : null}
          {curvePath ? (
            <Path
              d={curvePath}
              fill="none"
              stroke={enabled ? Palette.accent : Palette.textMuted}
              strokeWidth={2.2}
            />
          ) : null}
          {points.map((pt, i) => (
            <Circle
              key={EQ_BAND_LABELS[i]}
              cx={pt.x}
              cy={pt.y}
              r={3.2}
              fill={enabled ? Palette.cyan : Palette.textMuted}
            />
          ))}
        </Svg>
      </View>

      <View style={styles.fadersRow}>
        {EQ_BAND_LABELS.map((label, idx) => (
          <VerticalFader
            key={label}
            label={label}
            value={bands[idx] ?? 0}
            disabled={!enabled}
            onChange={(val) => onChangeBand(idx, val)}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  curveBox: {
    height: 86,
    borderRadius: 12,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
    overflow: 'hidden',
  },
  fadersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
});

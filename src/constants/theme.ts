import { Platform } from 'react-native';

export const Palette = {
  bg: '#090B10',
  surface: '#121620',
  surfaceElevated: '#1A2030',
  surfaceGlass: 'rgba(20, 25, 38, 0.92)',
  border: '#252C3F',
  text: '#F3F6FC',
  textSecondary: '#8F9BB3',
  textMuted: '#5D6982',
  accent: '#00E5A3',
  accentDim: 'rgba(0, 229, 163, 0.14)',
  cyan: '#19D3FF',
  danger: '#FF5C7A',
  warning: '#FFB547',
} as const;

export const Colors = {
  light: {
    text: Palette.text,
    background: Palette.bg,
    backgroundElement: Palette.surface,
    backgroundSelected: Palette.surfaceElevated,
    textSecondary: Palette.textSecondary,
  },
  dark: {
    text: Palette.text,
    background: Palette.bg,
    backgroundElement: Palette.surface,
    backgroundSelected: Palette.surfaceElevated,
    textSecondary: Palette.textSecondary,
  },
} as const;

export type ThemeColor = keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
    serif: 'Georgia, serif',
    rounded: 'ui-rounded, sans-serif',
    mono: 'monospace',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 56, android: 64, default: 56 });
export const MaxContentWidth = 860;

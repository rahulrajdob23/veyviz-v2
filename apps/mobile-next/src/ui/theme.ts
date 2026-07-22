import type { TextStyle, ViewStyle } from 'react-native';

export const colors = {
  surface: '#111417',
  surfaceDim: '#111417',
  surfaceContainerLowest: '#0b0e11',
  surfaceContainerLow: '#191c1f',
  surfaceContainer: '#1d2023',
  surfaceContainerHigh: '#272a2e',
  onSurface: '#e1e2e7',
  onSurfaceVariant: '#c0c7d4',
  outline: '#8b919d',
  outlineVariant: '#414752',
  primary: '#a2c9ff',
  primaryContainer: '#58a6ff',
  onPrimaryContainer: '#003a6b',
  critical: '#f85149',
  warning: '#e3b341',
  success: '#3fb950',
  borderMuted: '#30363d',
  transparent: 'transparent',
} as const;

export const spacing = {
  xs: 6,
  sm: 12,
  md: 16,
  lg: 24,
  xl: 40,
} as const;

export const radii = {
  default: 2,
  lg: 4,
  xl: 8,
  circle: 9999,
} as const;

export const typography = {
  headline: {
    fontFamily: 'Inter',
    fontSize: 24,
    fontWeight: '700',
    lineHeight: 32,
  } satisfies TextStyle,
  title: {
    fontFamily: 'Inter',
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 28,
  } satisfies TextStyle,
  body: {
    fontFamily: 'Inter',
    fontSize: 14,
    fontWeight: '400',
    lineHeight: 20,
  } satisfies TextStyle,
  bodyLarge: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
  } satisfies TextStyle,
  label: {
    fontFamily: 'JetBrains Mono',
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  } satisfies TextStyle,
} as const;

export const dimensions = {
  minimumTouchTarget: 44,
  actionHeight: 48,
  largeActionHeight: 52,
  contentMaxWidth: 560,
} as const;

export const shadows = {
  card: {
    elevation: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  } satisfies ViewStyle,
} as const;

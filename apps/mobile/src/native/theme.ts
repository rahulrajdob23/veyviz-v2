import type { TextStyle, ViewStyle } from 'react-native';

export const colors = {
  surface: '#111417',
  surfaceDim: '#111417',
  surfaceBright: '#37393d',
  surfaceContainerLowest: '#0b0e11',
  surfaceContainerLow: '#191c1f',
  surfaceContainer: '#1d2023',
  surfaceContainerHigh: '#272a2e',
  surfaceContainerHighest: '#323538',
  onSurface: '#e1e2e7',
  onSurfaceVariant: '#c0c7d4',
  inverseSurface: '#e1e2e7',
  inverseOnSurface: '#2e3134',
  outline: '#8b919d',
  outlineVariant: '#414752',
  surfaceTint: '#a2c9ff',
  primary: '#a2c9ff',
  onPrimary: '#00315c',
  primaryContainer: '#58a6ff',
  onPrimaryContainer: '#003a6b',
  inversePrimary: '#0060aa',
  secondary: '#c2c7d0',
  onSecondary: '#2c3138',
  secondaryContainer: '#42474f',
  onSecondaryContainer: '#b1b5bf',
  tertiary: '#ffba42',
  onTertiary: '#432c00',
  tertiaryContainer: '#da9600',
  onTertiaryContainer: '#4f3400',
  error: '#ffb4ab',
  onError: '#690005',
  errorContainer: '#93000a',
  onErrorContainer: '#ffdad6',
  primaryFixed: '#d3e4ff',
  primaryFixedDim: '#a2c9ff',
  onPrimaryFixed: '#001c38',
  onPrimaryFixedVariant: '#004882',
  secondaryFixed: '#dee2ec',
  secondaryFixedDim: '#c2c7d0',
  onSecondaryFixed: '#171c23',
  onSecondaryFixedVariant: '#42474f',
  tertiaryFixed: '#ffddaf',
  tertiaryFixedDim: '#ffba42',
  onTertiaryFixed: '#281800',
  onTertiaryFixedVariant: '#614000',
  background: '#111417',
  onBackground: '#e1e2e7',
  surfaceVariant: '#323538',
  critical: '#F85149',
  warning: '#E3B341',
  success: '#3FB950',
  borderMuted: '#30363D',
  textPrimary: '#F0F6FC',
  textSecondary: '#8B949E',
  black: '#000000',
  white: '#FFFFFF',
  transparent: 'transparent',
  scrim: 'rgba(0, 0, 0, 0.60)',
  criticalMuted: 'rgba(248, 81, 73, 0.10)',
  warningMuted: 'rgba(227, 179, 65, 0.10)',
  primaryMuted: 'rgba(162, 201, 255, 0.10)',
} as const;

export const spacing = {
  none: 0,
  half: 2,
  unit: 4,
  xs: 6,
  stackSm: 8,
  sm: 12,
  stackMd: 16,
  md: 20,
  stackLg: 24,
  lg: 32,
  xl: 40,
  gutterMobile: 16,
  gutterTablet: 24,
  marginScreen: 16,
} as const;

// The HTML exports override Tailwind's radius names with these exact values.
export const radii = {
  default: 2,
  lg: 4,
  xl: 8,
  full: 12,
  circle: 9999,
} as const;

// DESIGN.md also records the broader semantic radius scale.
export const designRadii = {
  sm: 2,
  default: 4,
  md: 6,
  lg: 8,
  xl: 12,
  full: 9999,
} as const;

export const fontFamilies = {
  sans: 'Inter',
  mono: 'JetBrains Mono',
  icons: 'Material Symbols Outlined',
} as const;

export const fonts = {
  inter: fontFamilies.sans,
  mono: fontFamilies.mono,
} as const;

const type = <T extends TextStyle>(value: T): T => value;

export const typography = {
  headlineLg: type({
    fontFamily: fontFamilies.sans,
    fontSize: 24,
    fontWeight: '700',
    lineHeight: 32,
    letterSpacing: 0,
  }),
  headlineMd: type({
    fontFamily: fontFamilies.sans,
    fontSize: 20,
    fontWeight: '600',
    lineHeight: 28,
    letterSpacing: 0,
  }),
  headlineLgMobile: type({
    fontFamily: fontFamilies.sans,
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 28,
    letterSpacing: 0,
  }),
  bodyLg: type({
    fontFamily: fontFamilies.sans,
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
    letterSpacing: 0,
  }),
  bodyMd: type({
    fontFamily: fontFamilies.sans,
    fontSize: 14,
    fontWeight: '400',
    lineHeight: 20,
    letterSpacing: 0,
  }),
  monoLabelLg: type({
    fontFamily: fontFamilies.mono,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
    letterSpacing: 0,
  }),
  monoLabelSm: type({
    fontFamily: fontFamilies.mono,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
    letterSpacing: 0,
  }),
  micro: type({
    fontFamily: fontFamilies.mono,
    fontSize: 10,
    fontWeight: '500',
    lineHeight: 14,
    letterSpacing: 0,
  }),
} as const;

export const dimensions = {
  appBarHeight: 56,
  bottomNavHeight: 64,
  minimumTouchTarget: 44,
  compactControlHeight: 40,
  controlHeight: 44,
  actionHeight: 48,
  largeActionHeight: 52,
  iconButton: 40,
  avatar: 32,
  statusDot: 8,
  thumbnail: 96,
  fab: 56,
  mobileCanvasWidth: 390,
  wideMobileCanvasWidth: 706,
} as const;

export const borders = {
  hairline: 1,
  emphasis: 3,
  critical: 4,
} as const;

export const shadows = {
  card: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  } satisfies ViewStyle,
  floating: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 6,
  } satisfies ViewStyle,
} as const;

export const theme = {
  colors,
  spacing,
  radii,
  designRadii,
  fontFamilies,
  fonts,
  typography,
  dimensions,
  borders,
  shadows,
} as const;

export type ThemeColor = keyof typeof colors;
export type TypographyVariant = keyof typeof typography;

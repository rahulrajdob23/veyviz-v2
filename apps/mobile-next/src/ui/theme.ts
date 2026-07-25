import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export const colors = {
  surface: '#111417',
  surfaceDim: '#111417',
  surfaceContainerLowest: '#0b0e11',
  surfaceContainerLow: '#191c1f',
  surfaceContainer: '#1d2023',
  surfaceContainerHigh: '#272a2e',
  surfaceContainerHighest: '#323538',
  onSurface: '#e1e2e7',
  onSurfaceVariant: '#c0c7d4',
  outline: '#8b919d',
  outlineVariant: '#414752',
  primary: '#a2c9ff',
  onPrimary: '#00315c',
  primaryContainer: '#58a6ff',
  onPrimaryContainer: '#003a6b',
  tertiary: '#ffba42',
  onTertiary: '#432c00',
  error: '#ffb4ab',
  onError: '#690005',
  errorContainer: '#93000a',
  onErrorContainer: '#ffdad6',
  critical: '#f85149',
  warning: '#e3b341',
  success: '#3fb950',
  borderMuted: '#30363d',
  textPrimary: '#f0f6fc',
  textSecondary: '#8b949e',
  transparent: 'transparent',
  /** Translucent surfaceContainerLowest, for chips and state layers over video. */
  scrim: 'rgba(11, 14, 17, 0.75)',
  scrimStrong: 'rgba(11, 14, 17, 0.88)',
} as const;

/**
 * Tonal layers from the Vigilant Guard spec. Depth comes from these plus a 1px
 * outline, never from drop shadows.
 */
export const elevation = {
  base: colors.surfaceContainerLowest,
  surface: colors.surfaceContainer,
  overlay: colors.surfaceContainerHigh,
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

/**
 * The design system splits UI narrative (sans) from operational metadata
 * (mono): timestamps, camera IDs, plate numbers and job IDs are monospaced so
 * alphanumeric strings align vertically when scanning. No font files are
 * bundled, so we use the platform's own monospace face rather than shipping
 * JetBrains Mono — the vertical-alignment property is what the spec is after.
 */
const monoFamily = Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' });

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
  subtitle: {
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 22,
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
    fontFamily: monoFamily,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
    letterSpacing: 0.4,
  } satisfies TextStyle,
  /**
   * Bottom-tab labels. Interface text, so Inter rather than mono — the design
   * system reserves the monospace face for operational metadata, and mono is
   * also too wide here: "Recordings" in 12dp mono overflows a fifth of a 384dp
   * screen and truncated to "Recordi…" on a Galaxy F22.
   */
  navLabel: {
    fontFamily: 'Inter',
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  } satisfies TextStyle,
  /** Section headers: mono, tracked out, used above each dashboard block. */
  sectionLabel: {
    fontFamily: monoFamily,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
    letterSpacing: 1.2,
  } satisfies TextStyle,
  /** Operational metadata inline with body copy. */
  metadata: {
    fontFamily: monoFamily,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
  } satisfies TextStyle,
  /** Large-format numerals on status tiles. */
  metric: {
    fontFamily: 'Inter',
    fontSize: 28,
    fontWeight: '700',
    lineHeight: 34,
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

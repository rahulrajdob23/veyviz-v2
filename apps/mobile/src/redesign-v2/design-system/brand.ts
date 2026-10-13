import type { ThemeScheme } from './theme';

// The supplied files are named for the UI they sit in, not for their ink:
// "veyviz-logo-light-transparent" is the logo FOR a light interface, so it is
// dark ink. Renamed on the way in to say which background they sit on, because
// the original names invert under a variable called `scheme`.
const HORIZONTAL = {
  light: require('./brand/logo-horizontal-on-light.png'),
  dark: require('./brand/logo-horizontal-on-dark.png'),
} as const;

const MARK = {
  light: require('./brand/logo-mark-on-light.png'),
  dark: require('./brand/logo-mark-on-dark.png'),
} as const;

// Source artwork is 640x205. Metro treats the base file as 1x, so callers must
// always set an explicit size; this ratio exists so they can set one dimension
// and derive the other instead of guessing and squashing the wordmark. The mark
// is square (512x512) and needs no ratio - the constant that said so was never
// read by anything.
const HORIZONTAL_ASPECT_RATIO = 640 / 205;

export function horizontalLogo(scheme: ThemeScheme) {
  return HORIZONTAL[scheme];
}

export function logoMark(scheme: ThemeScheme) {
  return MARK[scheme];
}

/** Height that keeps the wordmark at `width` without distorting it. */
export function horizontalLogoHeight(width: number): number {
  return Math.round(width / HORIZONTAL_ASPECT_RATIO);
}

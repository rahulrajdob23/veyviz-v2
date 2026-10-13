export const spacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
} as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;

export const touch = { minimum: 44 } as const;

export const fontSize = {
  caption: 11,
  label: 13,
  body: 15,
  section: 17,
  title: 22,
  display: 34,
} as const;

export const lineHeight = {
  caption: 16,
  label: 18,
  body: 22,
  section: 24,
  title: 28,
  display: 40,
} as const;

export const fontWeight = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  heavy: '800',
} as const;

// One family, per DESIGN_SYSTEM.md "Type" - Inter, loaded via
// @expo-google-fonts/inter and gated behind RedesignV2App's font-ready splash.
// Every weight below must be requested from useFonts() with this exact name.
export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  heavy: 'Inter_800ExtraBold',
  // ponytail: 'monospace' is Android's generic system alias and needs no font
  // load; iOS has no such alias and silently falls back to its system font
  // instead of crashing. Design system is Android-first. Upgrade path: select
  // an explicit iOS monospace name (e.g. 'Courier') with Platform.select where
  // plate numbers actually render.
  mono: 'monospace',
} as const;

// Every foreground/backdrop pair below is asserted against WCAG AA (4.5:1) by
// tokens.contract.test.mjs. Three values here differ from the plan's table
// because the plan only ever measured the light theme, and only against `bg`:
//
//   light text3   #666F80 -> #656E7F   was 4.46 on surface2
//   dark  text3   #6C7688 -> #818B9B   was 3.40 on surface2
//   dark  primary #5B82FF -> #5D84FF   was 4.44 on primarySoft
//
// Hue and saturation are unchanged in all three; only lightness moved, by the
// smallest step that clears the floor.
//
// Six values also differ from the design system itself
// (docs/design/mobile-v2/docs/mobile-design-v2/DESIGN_SYSTEM.md), not from the plan.
// Every light accent is a step darker, and text3 moves in both themes:
//
//   light text3   #8B94A3 -> #656E7F   design was 2.70 on surface2
//   light primary #2E5BFF -> #2856FF   design was 4.47 on primarySoft
//   light healthy #0FA968 -> #0B7B4C   design was 2.70 on healthySoft
//   light warning #E39A0B -> #916307   design was below the floor on warningSoft
//   light danger  #E23D42 -> #CD1F24   design was below the floor on dangerSoft
//   light intel   #7A5AF8 -> #6A47F7   design was below the floor on intelSoft
//   dark  text3   #6C7688 -> #818B9B   design was 3.40 on surface2
//
// The design system says accent-on-surface is "reserved for chips, icons, large
// text", which would put these pairs on the 3:1 threshold rather than 4.5:1. Its
// own components do not hold to that: StatusPill renders the accent as 13px label
// text on the soft fill, and Avatar renders primary as 13px bold on primarySoft.
// 13px is small text, so 4.5:1 governs, and the design's values do not reach it.
//
// Hue and saturation are unchanged throughout; only lightness moved, by the
// smallest step that clears the floor. If a component is ever built that uses an
// accent only as a large-text or icon fill, that component may use the design's
// lighter original - the floor follows the usage, not the token.
//
// A seventh accent pair, dangerHigh / dangerHighSoft, is in neither table above.
// DESIGN_SYSTEM.md never lists it; the prototype defines High severity's burnt
// orange inline instead, at `Veyviz Mobile v2.dc.html` line 1245 (`sevMap.high`),
// as accent #E4632B on a 16% tint of itself, and reuses it for the High chip on
// line 1267. With no token for it, `high` had to borrow plain `danger` - which on
// a tenant carrying 77 High alerts meant a genuine Critical arriving drew exactly
// the red already filling the screen:
//
//   light dangerHigh      #E4632B -> #B54717   design was 3.43 on surface, 2.85 on its own soft
//   dark  dangerHigh      #E4632B unchanged    already 4.54 on surface2, the tightest dark backdrop
//   light dangerHighSoft  #FBE6DD unchanged    the design's own 16% tint resolved over surface
//   dark  dangerHighSoft  #372724 -> #2F211F   the same tint over dark surface was 4.14 on the accent
//
// Same recipe as the six above: hue and saturation held, only lightness moved, by
// the smallest step that clears the floor. Soft fills are backdrops rather than
// foregrounds, so one is only moved when the accent it carries has no room left to
// darken into it - which is the dark theme's case, where the accent is already the
// design's own value. Measured after the move: light #B54717 is 5.41 on surface,
// 4.96 on bg, 4.78 on surface2, 4.50 on its soft; dark #E4632B is 5.04 on surface,
// 5.47 on bg, 4.54 on surface2, 4.50 on its soft.
//
// What the floor costs here is worth stating rather than burying. Darkened far
// enough to clear 4.5:1 on a near-white fill, light dangerHigh lands at relative
// luminance 0.1439 against light danger's 0.1409 - 1.02:1 between the two inks.
// They are the same darkness and differ only in hue (18 degrees against 358),
// which is precisely the difference red-green colour blindness erases. This pair
// makes High and Critical different colours; it does not make them distinguishable
// ones, and severity must still be carried by mark and label the way AlertChipRail
// carries it. The dark theme fares better - its accent sits at lightness 0.53,
// light enough that the orange still reads as orange next to the red.
export const palette = {
  light: {
    bg: '#F3F5F9',
    surface: '#FFFFFF',
    surface2: '#EDF1F7',
    border: '#E4E8F0',
    text: '#151A23',
    text2: '#5A6472',
    text3: '#656E7F',
    primary: '#2856FF',
    primarySoft: '#E9EEFF',
    healthy: '#0B7B4C',
    healthySoft: '#E2F6ED',
    warning: '#916307',
    warningSoft: '#FCF1DA',
    danger: '#CD1F24',
    dangerSoft: '#FCE7E7',
    dangerHigh: '#B54717',
    dangerHighSoft: '#FBE6DD',
    intel: '#6A47F7',
    intelSoft: '#EFEAFE',
    scrim: 'rgba(0,0,0,0.55)',
  },
  dark: {
    bg: '#0E1218',
    surface: '#161B23',
    surface2: '#1E242E',
    border: '#28303B',
    text: '#EEF2F8',
    text2: '#A4AEBE',
    text3: '#818B9B',
    primary: '#5D84FF',
    primarySoft: '#182347',
    healthy: '#2BC47E',
    healthySoft: '#10301F',
    warning: '#F0B23C',
    warningSoft: '#33280F',
    danger: '#FF5A61',
    dangerSoft: '#3A1618',
    dangerHigh: '#E4632B',
    dangerHighSoft: '#2F211F',
    intel: '#9E86FF',
    intelSoft: '#241C40',
    scrim: 'rgba(0,0,0,0.65)',
  },
} as const;

export type SpacingToken = keyof typeof spacing;
export type RadiusToken = keyof typeof radius;
export type PaletteToken = keyof typeof palette.light;

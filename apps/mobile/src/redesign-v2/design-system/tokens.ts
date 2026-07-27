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
// One further value differs from the design prototype itself, not from the plan.
// `Veyviz Mobile v2.dc.html` declares its primary accent as #2E5BFF (the default
// of its "Primary accent" brand prop). That colour measures 4.47:1 against this
// theme's own primarySoft #E9EEFF - under the 4.5 floor - so light.primary is
// #2856FF, which measures 4.69:1. It is fine on white (5.18:1); the failure is
// only against the soft fill the design pairs it with. This is the one place the
// palette knowingly departs from the prototype, and it departs to stay legible.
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
    intel: '#9E86FF',
    intelSoft: '#241C40',
    scrim: 'rgba(0,0,0,0.65)',
  },
} as const;

export type SpacingToken = keyof typeof spacing;
export type RadiusToken = keyof typeof radius;
export type PaletteToken = keyof typeof palette.light;

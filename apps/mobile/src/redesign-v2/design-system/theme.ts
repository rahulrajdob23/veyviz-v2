import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

import {
  fontFamily,
  fontSize,
  fontWeight,
  lineHeight,
  palette,
  radius,
  spacing,
  touch,
  type PaletteToken,
} from './tokens';

export type ThemeScheme = 'light' | 'dark';

export type Theme = {
  scheme: ThemeScheme;
  color: Record<PaletteToken, string>;
  spacing: typeof spacing;
  radius: typeof radius;
  fontSize: typeof fontSize;
  lineHeight: typeof lineHeight;
  fontWeight: typeof fontWeight;
  fontFamily: typeof fontFamily;
  touch: typeof touch;
};

export function buildTheme(scheme: ThemeScheme): Theme {
  return {
    scheme,
    color: { ...palette[scheme] },
    spacing,
    radius,
    fontSize,
    lineHeight,
    fontWeight,
    fontFamily,
    touch,
  };
}

// The prototype's own brand prop declares `defaultTheme: 'light'`
// (Veyviz Mobile v2.dc.html line 1071). The app used to follow the phone's
// colour scheme instead, so it was dark whenever the phone was - which is not a
// setting the design ever gave the phone. The owner changes this in Settings.
export const DEFAULT_SCHEME: ThemeScheme = 'light';

const ThemeContext = createContext<Theme>(buildTheme(DEFAULT_SCHEME));

const ThemeControlContext = createContext<{
  scheme: ThemeScheme;
  setScheme: (next: ThemeScheme) => void;
}>({ scheme: DEFAULT_SCHEME, setScheme: () => undefined });

export function ThemeProvider({
  scheme,
  children,
}: {
  // Optional. A caller that passes one pins the starting scheme - the app does
  // it once at boot with the owner's stored choice, and tests do it to render a
  // known theme. Omitted, the design's own default applies. Either way the
  // Settings toggle can still change it from here on.
  scheme?: ThemeScheme;
  children: React.ReactNode;
}) {
  const [active, setActive] = useState<ThemeScheme>(scheme ?? DEFAULT_SCHEME);
  useEffect(() => {
    if (scheme) setActive(scheme);
  }, [scheme]);

  const value = useMemo(() => buildTheme(active), [active]);
  const control = useMemo(() => ({ scheme: active, setScheme: setActive }), [active]);
  return React.createElement(
    ThemeContext.Provider,
    { value },
    React.createElement(ThemeControlContext.Provider, { value: control }, children),
  );
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

// Read by the Settings screen's Appearance control, and by nothing else - every
// other consumer wants the resolved tokens from useTheme(), not the switch.
export function useThemeControl() {
  return useContext(ThemeControlContext);
}

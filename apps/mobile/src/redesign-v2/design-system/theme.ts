import React, { createContext, useContext, useMemo } from 'react';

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

const ThemeContext = createContext<Theme>(buildTheme('dark'));

export function ThemeProvider({
  scheme,
  children,
}: {
  scheme: ThemeScheme;
  children: React.ReactNode;
}) {
  const value = useMemo(() => buildTheme(scheme), [scheme]);
  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

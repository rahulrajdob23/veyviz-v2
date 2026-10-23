import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
  fontFamily: Record<keyof typeof fontFamily, string | undefined>;
  touch: typeof touch;
};

export function resolveFontFamily(language: string): Theme['fontFamily'] {
  // Leaving the family unset selects each platform's Arabic-capable system font.
  return language === 'ar'
    ? { regular: undefined, medium: undefined, semibold: undefined, bold: undefined, heavy: undefined, mono: undefined }
    : fontFamily;
}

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

// The strips behind the notch and the home indicator are painted by App.tsx,
// which sits above this provider and so cannot read useTheme(). Until now it
// read the owner's stored choice once at launch and never again, so picking
// Dark in Settings gave them a black app framed top and bottom by two bright
// bars that only went away after the phone had force-closed the app. This is
// how the frame hears about the change: one announcement, made where the
// scheme actually changes, rather than a second copy of the storage rules.
type SchemeListener = (scheme: ThemeScheme) => void;
const schemeListeners = new Set<SchemeListener>();

export function subscribeToScheme(listener: SchemeListener): () => void {
  schemeListeners.add(listener);
  return () => {
    schemeListeners.delete(listener);
  };
}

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

  // Deliberately silent on the first render. The frame above reads the same
  // stored choice for itself, and announcing the default here before that read
  // has landed would push the frame back to light a moment after it had gone
  // dark. Only a real change - the stored choice arriving, or the owner using
  // the Settings toggle - is worth telling anyone about.
  const announced = useRef(false);
  useEffect(() => {
    if (!announced.current) {
      announced.current = true;
      return;
    }
    schemeListeners.forEach((listener) => listener(active));
  }, [active]);

  const value = useMemo(() => buildTheme(active), [active]);
  const control = useMemo(() => ({ scheme: active, setScheme: setActive }), [active]);
  return React.createElement(
    ThemeContext.Provider,
    { value },
    React.createElement(ThemeControlContext.Provider, { value: control }, children),
  );
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  const { i18n } = useTranslation();
  const isRTL = i18n.language === 'ar';
  return useMemo(() => isRTL ? {
    ...theme,
    fontFamily: resolveFontFamily('ar'),
  } : theme, [theme, isRTL]);
}

// Read by the Settings screen's Appearance control, and by nothing else - every
// other consumer wants the resolved tokens from useTheme(), not the switch.
export function useThemeControl() {
  return useContext(ThemeControlContext);
}

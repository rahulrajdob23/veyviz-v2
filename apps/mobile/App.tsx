import React, { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import type { NativeApp as NativeAppComponent } from './src/native/NativeApp';
import { createBiometricFlagStorage } from './src/redesign-v2/auth/protectedStorage';
import { palette } from './src/redesign-v2/design-system/tokens';
import { isRedesignV2Enabled } from './src/redesign-v2/designVersion';
import { isThemeScheme, THEME_KEY } from './src/redesign-v2/more/settingsModel';

// Without this, a single throw anywhere in the tree unmounts everything and the
// owner is left holding a blank white phone with no way forward and no report
// that it happened. It sits outside VeyvizApp on purpose: the interface modules
// are require()d during that component's render, so a module that throws on
// load is only catchable from a boundary that is already mounted above it.
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // Deliberately empty. Nothing is reported anywhere yet - no crash-reporting
    // service is installed and no account exists to send to - and the error text
    // itself is not safe to keep: it can carry a camera name or a number plate.
    // A reporting SDK, once approved, hooks in here and nowhere else.
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }
    return (
      <View style={styles.recovery}>
        <Text style={styles.recoveryTitle}>Something went wrong</Text>
        <Text style={styles.recoveryBody}>
          The app stopped part way through opening this screen. Nothing you have saved is affected.
          Try again, and if it keeps happening, close the app fully and reopen it.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => this.setState({ failed: false })}
          style={styles.recoveryButton}
        >
          <Text style={styles.recoveryButtonLabel}>Try again</Text>
        </Pressable>
      </View>
    );
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <VeyvizApp />
    </AppErrorBoundary>
  );
}

// This SafeAreaView sits above ThemeProvider - RedesignV2App only mounts it
// several renders further down, once fonts and auth are resolved - so the
// frame behind the notch and the home indicator can't read useTheme(). It has
// to go straight to the same storage key Settings writes to and RedesignV2App
// itself reads (THEME_KEY), or dark mode keeps showing a light band top and
// bottom while the app underneath it is black.
export function useFrameScheme(): 'light' | 'dark' {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    let cancelled = false;
    void createBiometricFlagStorage()
      .getItemAsync(THEME_KEY)
      .then((value) => {
        if (!cancelled && isThemeScheme(value)) setScheme(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return scheme;
}

function VeyvizApp() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  const frameScheme = useFrameScheme();
  const frameColor = palette[frameScheme].bg;

  const proofScreen = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID;
  const proofRequested = __DEV__ && Boolean(proofScreen);
  const ProofHarness = proofRequested
    ? (require('./src/native/proof/NativeStitchProofHarness') as typeof import('./src/native/proof/NativeStitchProofHarness'))
    : undefined;
  const RedesignV2App = isRedesignV2Enabled()
    ? (
        require('./src/redesign-v2/RedesignV2App') as typeof import('./src/redesign-v2/RedesignV2App')
      ).RedesignV2App
    : undefined;
  // Resolved before NativeApp is loaded, because the harness can be present and
  // still decline to render - it is `isNativeStitchProofRequested` that decides,
  // not the module existing. Keying off the module alone would leave nothing to
  // fall back to on the branch where the harness loads but stands down.
  const proofShowing = Boolean(ProofHarness?.isNativeStitchProofRequested(proofScreen, __DEV__));
  // Required lazily for the same reason as the two above, and it is the one that
  // was still eager. NativeApp reaches expo-video through its recording surface,
  // and that module throws on import wherever no native module is present - which
  // is every render test that mounts this file. It also keeps 200KB of the v1
  // interface out of the graph entirely whenever v2 is the interface being shown,
  // which is now every build profile.
  const NativeApp: typeof NativeAppComponent | undefined =
    proofShowing || RedesignV2App
      ? undefined
      : (require('./src/native/NativeApp') as typeof import('./src/native/NativeApp')).NativeApp;

  return (
    <SafeAreaProvider>
      {/* No 'bottom' edge here: AppTabs' bottom tab bar already reserves the
          home-indicator inset itself (React Navigation's BottomTabBar adds
          insets.bottom on top of tabBarStyle automatically), so consuming it
          again here was double-counting it - the tab bar floated a full
          inset's height above the true bottom of the screen, with a strip of
          this frame colour showing underneath it. Screens that render outside
          the tab bar (auth screens, full-screen sheets) add their own
          paddingBottom: insets.bottom where they need it instead. */}
      <SafeAreaView
        edges={['top', 'right', 'left']}
        style={[styles.container, { backgroundColor: frameColor }]}
      >
        <View
          accessibilityElementsHidden={!active}
          importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
          style={styles.application}
        >
          {proofShowing && ProofHarness ? (
            <ProofHarness.NativeStitchProofHarness />
          ) : RedesignV2App ? (
            <RedesignV2App />
          ) : NativeApp ? (
            <NativeApp />
          ) : null}
        </View>
        {!active ? (
          <View
            accessible
            accessibilityLabel="Veyviz privacy shield. Protected while the application is inactive."
            accessibilityLiveRegion="polite"
            accessibilityRole="summary"
            accessibilityViewIsModal
            importantForAccessibility="yes"
            style={styles.privacyShield}
          >
            <Text importantForAccessibility="no" style={styles.privacyTitle}>
              VEYVIZ
            </Text>
            <Text importantForAccessibility="no" style={styles.privacyText}>
              Protected while the application is inactive
            </Text>
          </View>
        ) : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  // backgroundColor is applied inline from useFrameScheme() above, not here -
  // it has to track the owner's stored Appearance choice (light by default,
  // same as design-system/theme.ts DEFAULT_SCHEME) or the strip behind the
  // notch and the home indicator stays light grey while a dark-mode app
  // renders underneath it.
  container: { flex: 1 },
  application: { flex: 1 },
  recovery: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    backgroundColor: '#F3F5F9',
  },
  recoveryTitle: { color: '#151A23', fontSize: 20, fontWeight: '700', textAlign: 'center' },
  recoveryBody: {
    color: '#5A6472',
    fontSize: 15,
    lineHeight: 22,
    marginTop: 12,
    textAlign: 'center',
  },
  recoveryButton: {
    marginTop: 24,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#2856FF',
  },
  recoveryButtonLabel: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  privacyShield: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 10000,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#07111f',
  },
  privacyTitle: { color: '#a2c9ff', fontSize: 24, fontWeight: '800', letterSpacing: 4 },
  privacyText: { color: '#d7e3f7', fontSize: 14, marginTop: 12 },
});

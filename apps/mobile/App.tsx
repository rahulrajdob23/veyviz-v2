import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import type { NativeApp as NativeAppComponent } from './src/native/NativeApp';
import { createBiometricFlagStorage } from './src/redesign-v2/auth/protectedStorage';
import { launchInsets } from './src/redesign-v2/design-system/safeArea';
import { subscribeToScheme } from './src/redesign-v2/design-system/theme';
import { palette } from './src/redesign-v2/design-system/tokens';
import { isRedesignV2Enabled } from './src/redesign-v2/designVersion';
import { isThemeScheme, THEME_KEY } from './src/redesign-v2/more/settingsModel';

// Without this, a single throw anywhere in the tree unmounts everything and the
// owner is left holding a blank white phone with no way forward and no report
// that it happened. It sits outside VeyvizApp on purpose: the interface modules
// are require()d during that component's render, so a module that throws on
// load is only catchable from a boundary that is already mounted above it.
// The recovery screen is its own function component so it can use hooks: it has
// to follow the owner's Dark choice like everything else (a full-screen white
// flash on a dark phone reads as a second fault), and it has to scroll, because
// at a large text setting the title and the body alone filled the phone and the
// only way out - the button - was off the bottom of it with nothing to drag.
function RecoveryScreen({ attempts, onRetry }: { attempts: number; onRetry: () => void }) {
  const scheme = useFrameScheme();
  const colour = palette[scheme];
  // "Try again" re-renders the same tree that just threw. When the fault is in
  // the interface itself that is the same fault again, and telling the owner to
  // keep pressing is advice that cannot work. After the second time the screen
  // stops pretending, says so, and takes the button away with it - leaving a
  // button the same screen has just called useless is worse than saying nothing.
  //
  // Neither sentence claims anything this screen cannot know. It used to say
  // "Nothing you have saved is affected" (a render that threw part way through
  // says nothing at all about what reached the server) and "this phone needs
  // the latest version of Veyviz" (no version was checked, and none may exist).
  // Both were reassurance and diagnosis the app had invented.
  const persistent = attempts >= 2;
  const body = persistent
    ? 'The app stopped again in the same place. Trying again here will not get past it. Close the app fully and open it again.'
    : 'The app stopped part way through opening this screen. Try again, and if it keeps happening, close the app fully and open it again.';
  // The frame the rest of the app sits in is drawn below this screen, so its
  // padding does not apply here. Read at launch instead - see launchInsets.
  const insets = launchInsets();
  // accessibilityLiveRegion below is an Android-only property, and iOS gives the
  // "alert" role no VoiceOver trait at all - so on an iPhone the app collapsing
  // into this screen was still completely silent. Spoken explicitly there, and
  // only there, or TalkBack reads the same sentence twice.
  useEffect(() => {
    if (Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(`Something went wrong. ${body}`);
    }
  }, [body]);
  return (
    <ScrollView
      contentContainerStyle={[
        styles.recovery,
        { paddingBottom: 32 + insets.bottom, paddingTop: 32 + insets.top },
      ]}
      style={{ backgroundColor: colour.bg }}
      testID="app-recovery"
    >
      {/* A screen reader said nothing at all when the app collapsed into this -
          the owner heard silence and had no idea the screen had changed. */}
      <Text
        accessibilityLiveRegion="assertive"
        accessibilityRole="alert"
        style={[styles.recoveryTitle, { color: colour.text }]}
      >
        Something went wrong
      </Text>
      <Text style={[styles.recoveryBody, { color: colour.text2 }]}>{body}</Text>
      {persistent ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={[styles.recoveryButton, { backgroundColor: colour.primary }]}
        >
          <Text style={[styles.recoveryButtonLabel, { color: colour.surface }]}>Try again</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean; attempts: number }
> {
  state = { failed: false, attempts: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // Deliberately empty of reporting. Nothing is reported anywhere yet - no
    // crash-reporting service is installed and no account exists to send to -
    // and the error text itself is not safe to keep: it can carry a camera name
    // or a number plate. A reporting SDK, once approved, hooks in here and
    // nowhere else. The count is not the error; it is only how many times this
    // screen has had to be drawn, which is what decides the advice on it.
    this.setState((current) => ({ attempts: current.attempts + 1 }));
  }

  componentDidUpdate(_: { children: React.ReactNode }, previous: { failed: boolean }) {
    // The count is what decides whether the owner is told "close the app fully,
    // this phone needs the latest version". That advice is only honest about a
    // fault that keeps coming straight back. Without this reset the count ran
    // for the whole life of the app, so one crash months earlier turned an
    // unrelated single stumble into "it happened again in the same place" - a
    // diagnosis the app has no grounds for. Reaching here with failed already
    // false means the retry survived its render, so the next failure is new.
    if (previous.failed && !this.state.failed && this.state.attempts !== 0) {
      this.setState({ attempts: 0 });
    }
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }
    return (
      <RecoveryScreen
        attempts={this.state.attempts}
        onRetry={() => this.setState({ failed: false })}
      />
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
  // The stored value is only right at launch. The owner can change it in
  // Settings at any moment after that, and the frame used to go on showing the
  // scheme they had left behind until the app was force-closed - two bright
  // bars around a black app. ThemeProvider says when it changes.
  //
  // Once it has said so, the read below must not be allowed to land on top of
  // it. Reading the keystore is slow enough to still be in flight when a change
  // arrives, and the value it comes back with is the one the owner has just
  // moved on from - so the frame would snap back to the scheme they abandoned.
  const changed = useRef(false);
  useEffect(
    () =>
      subscribeToScheme((next) => {
        changed.current = true;
        setScheme(next);
      }),
    [],
  );
  useEffect(() => {
    let cancelled = false;
    void createBiometricFlagStorage()
      .getItemAsync(THEME_KEY)
      .then((value) => {
        if (!cancelled && !changed.current && isThemeScheme(value)) setScheme(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return scheme;
}

// The clock, the battery and the signal bars are drawn by the phone, not by us,
// and the phone picks their colour from the app's launch configuration - which
// is fixed to light. Painting the strip behind them dark (which is what the
// frame above now does when the owner picks Dark) therefore left dark icons on
// a near-black band: the owner lost the time and the battery for as long as
// Dark was on. This is the one thing that has to be told about the change.
export function FrameStatusBar() {
  const scheme = useFrameScheme();
  return <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />;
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
      <FrameStatusBar />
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
      </SafeAreaView>
      {/* Outside the SafeAreaView on purpose. Inside it the cover was inset by
          the notch and the home indicator, so the app it is hiding still showed
          in the strips top and bottom - which on a security app means a live
          camera or a number plate visible in the recent-apps switcher. This is
          the whole window. */}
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
  // flexGrow rather than flex: this is a ScrollView's content container, so it
  // fills the screen when the text is small and grows past it - carrying the
  // button into reach - when the owner has their phone's text turned up.
  // Colours come from the palette inline; the crash screen follows Dark too.
  recovery: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 32,
  },
  recoveryTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  recoveryBody: {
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
  },
  recoveryButtonLabel: { fontSize: 16, fontWeight: '600' },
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

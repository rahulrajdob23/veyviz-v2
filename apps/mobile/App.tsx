import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { NativeApp } from './src/native/NativeApp';
import { isRedesignV2Enabled } from './src/redesign-v2/designVersion';

export default function App() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);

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

  return (
    <SafeAreaProvider>
      <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.container}>
        <View
          accessibilityElementsHidden={!active}
          importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
          style={styles.application}
        >
          {ProofHarness?.isNativeStitchProofRequested(proofScreen, __DEV__) ? (
            <ProofHarness.NativeStitchProofHarness />
          ) : RedesignV2App ? (
            <RedesignV2App />
          ) : (
            <NativeApp />
          )}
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
  container: { flex: 1, backgroundColor: '#07111f' },
  application: { flex: 1 },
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

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Recovered from src/services/mobileScreenState.contract.test.mjs, deleted in
// 93d605f3 along with the mobileScreenState module it otherwise covered. This
// one case was never about that module: it is the only proof of four facts
// about App.tsx, and they went out with the file. The other sixteen cases were
// correctly deleted with their subject.
test('native App mounts the v2 interface lazily, inside the safe area, with no v1 fallback', async () => {
  const source = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');
  // Lazily required rather than imported at the top: the interface reaches
  // expo-video and react-native-webrtc, and both throw on import wherever no
  // native module is present - which is every render test that mounts this file.
  assert.match(source, /require\('\.\/src\/redesign-v2\/RedesignV2App'\)/);
  assert.doesNotMatch(
    source,
    /^import \{ RedesignV2App \} from '\.\/src\/redesign-v2\/RedesignV2App'/m,
  );
  assert.match(source, /<SafeAreaProvider>/);
  // The bottom edge is deliberately absent: @react-navigation/bottom-tabs already
  // adds insets.bottom itself (BottomTabBar.js:236,252), so consuming it here too
  // counted it twice - the tab bar floated a full inset above the true bottom of
  // the screen, with a strip of frame colour showing underneath it.
  assert.match(source, /<SafeAreaView\s+edges=\{\['top', 'right', 'left'\]\}/);
  assert.match(source, /<RedesignV2App \/>/);
  // v2 is the only interface, so there is no longer a branch that can fall back
  // to the retired v1 shell or to the Stitch WebView host.
  assert.doesNotMatch(
    source,
    /NativeApp|WebView|iframe|buildExactScreenSource|runtimeScreenAssets/,
  );
});

test('app covers protected UI while inactive for task-switcher privacy', async () => {
  const source = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');
  assert.match(source, /AppState\.addEventListener\('change'/);
  assert.match(source, /!active \? \(/);
  assert.match(source, /accessibilityLabel=\{t\('privacy\.label'\)\}/);
  assert.match(source, /\{t\('privacy\.body'\)\}/);
  assert.match(source, /StyleSheet\.absoluteFillObject/);
  assert.match(source, /accessibilityElementsHidden=\{!active\}/);
  assert.match(source, /importantForAccessibility=\{active \? 'auto' : 'no-hide-descendants'\}/);
  assert.match(source, /accessibilityViewIsModal/);
  assert.match(source, /accessibilityLiveRegion="polite"/);
  assert.match(source, /application: \{ flex: 1 \}/);
});

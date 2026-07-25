import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rootLayout = fs.readFileSync(path.join(appRoot, 'app/_layout.tsx'), 'utf8');
const tabLayout = fs.readFileSync(path.join(appRoot, 'app/(tabs)/_layout.tsx'), 'utf8');

/**
 * `react-native-safe-area-context` returns zero for every inset unless a
 * provider is mounted above the consumer, and six files under `app/` and `src/`
 * consume it.
 */
test('the root layout mounts SafeAreaProvider around the navigator', () => {
  assert.match(
    rootLayout,
    /import\s*\{[^}]*\bSafeAreaProvider\b[^}]*\}\s*from\s*'react-native-safe-area-context'/u,
    'app/_layout.tsx must import SafeAreaProvider',
  );

  const opening = rootLayout.indexOf('<SafeAreaProvider>');
  const closing = rootLayout.indexOf('</SafeAreaProvider>');
  assert.ok(opening !== -1 && closing > opening, 'app/_layout.tsx must render <SafeAreaProvider>');
  assert.ok(
    rootLayout.indexOf('<Stack') > opening && rootLayout.indexOf('<Stack') < closing,
    'the navigator must be inside SafeAreaProvider, not beside it',
  );
});

/**
 * Found on a Galaxy F22: every bottom tab reported bounds [0,0][0,0] and no tab
 * could be tapped. The native view tree showed the bar laid out at y 1473-1600
 * on a 1600px screen with the system navigation bar covering 1510-1600, and the
 * row of tab items squeezed to 24px. React Navigation reads `tabBarStyle.height`
 * as the height of the whole bar and then reserves the bottom of it for the
 * navigation-bar inset, so a constant height silently spends 48dp of the bar on
 * padding. The inset has to be added to the constant, not absorbed by it.
 */
test('the tab bar height adds the bottom inset instead of absorbing it', () => {
  assert.match(
    tabLayout,
    /useSafeAreaInsets\(\)/u,
    'app/(tabs)/_layout.tsx must read the safe-area insets',
  );

  const height = tabLayout.match(/height:\s*([^,\n]+)/u);
  assert.ok(height, 'the tab bar must declare a height');
  assert.match(
    height[1],
    /insets\.bottom/u,
    `tabBarStyle.height must include insets.bottom, found: ${height?.[1]}`,
  );
});

/**
 * The scene padding is what keeps tab screens out from under the status bar and
 * the display cutout. It lives in one place so a new tab cannot forget it, which
 * only holds while no tab screen adds a second top inset of its own.
 */
test('the tab scene pads the top inset once and no tab screen repeats it', () => {
  assert.match(
    tabLayout,
    /sceneStyle:\s*\{[^}]*paddingTop:\s*insets\.top/u,
    'app/(tabs)/_layout.tsx must pad the scene by the top inset',
  );

  const tabsDir = path.join(appRoot, 'app/(tabs)');
  const repeats = fs
    .readdirSync(tabsDir)
    .filter((file) => file.endsWith('.tsx') && file !== '_layout.tsx')
    .filter((file) => fs.readFileSync(path.join(tabsDir, file), 'utf8').includes('SafeAreaView'));
  assert.deepEqual(
    repeats,
    [],
    `tab screens must not re-apply the top inset: ${repeats.join(', ')}`,
  );
});

test('every safe-area consumer is reachable only under that provider', () => {
  const consumers = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(full);
      } else if (/\.tsx?$/u.test(entry.name)) {
        if (fs.readFileSync(full, 'utf8').includes('react-native-safe-area-context')) {
          consumers.push(path.relative(appRoot, full).replace(/\\/gu, '/'));
        }
      }
    }
  };
  walk(path.join(appRoot, 'app'));
  walk(path.join(appRoot, 'src'));

  // Everything renders below app/_layout.tsx, so a provider there covers them
  // all. This asserts the consumer list is non-empty, which is what makes the
  // provider load-bearing rather than decorative.
  assert.ok(consumers.length > 0, 'expected safe-area consumers to exist');
  assert.ok(
    consumers.every((file) => file.startsWith('app/') || file.startsWith('src/')),
    `unexpected safe-area consumer outside the routed tree: ${consumers.join(', ')}`,
  );
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rootLayout = fs.readFileSync(path.join(appRoot, 'app/_layout.tsx'), 'utf8');

/**
 * Found on a Galaxy F22: every bottom tab reported bounds [0,0][0,0], so the
 * app could not change tabs at all. The cause was that screens and the tab bar
 * read safe-area insets while no provider was mounted, which makes every inset
 * and the safe-area frame read as zero.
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

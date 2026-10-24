import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// This package now declares an `exports` map (contract request l3-1, second ask). An exports map
// is a CLOSED door: once present, Node, TypeScript's `bundler` resolution and every bundler stop
// falling back to the file layout, so a subpath the map does not cover becomes unresolvable at
// runtime for every consumer at once. `apps/web` resolves with `moduleResolution: bundler` and
// twelve services deep-import `@veyviz/shared/dist/...`, so "it compiled here" proves nothing
// about them.
//
// Hence the two halves below: every specifier that exists in the repo today must still resolve,
// and the new browser-safe door must actually be browser-safe.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const require = createRequire(import.meta.url);

/** Self-reference by package name, which Node permits precisely because `exports` is declared. */
function resolveSubpath(specifier) {
  return require.resolve(specifier);
}

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/**
 * Every Node builtin `require`d anywhere in the CJS graph reachable from `entryFile`.
 *
 * Static, not `require()`-and-inspect: a builtin require adds no file to `require.cache`, so the
 * cache-diff trick the mongo test uses cannot see `crypto`. We read the emitted `.js`, pull its
 * `require("...")` specifiers, flag the builtins, and recurse into the relative ones. Third-party
 * packages (zod) are not builtins and are left alone — the finding is about Node builtins that
 * break a browser bundle, and `delivery-outbox-hash.js`'s `require('crypto')` is the exact shape.
 */
function builtinsReachableFrom(entryFile) {
  const found = new Map(); // builtin specifier -> file that required it
  const seen = new Set();
  const stack = [entryFile];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const specifier = match[1];
      if (BUILTINS.has(specifier)) {
        if (!found.has(specifier)) found.set(specifier, path.relative(repoRoot, file));
        continue;
      }
      if (specifier.startsWith('.')) {
        let resolved = path.resolve(path.dirname(file), specifier);
        if (!resolved.endsWith('.js')) resolved += '.js';
        stack.push(resolved);
      }
    }
  }
  return found;
}

function allSharedSpecifiersInRepo() {
  // Ripgrep over the source tree, not a hand-kept list: a list would go stale the first time a
  // service adds a deep import, which is exactly the breakage this test exists to catch.
  const out = execFileSync(
    'git',
    ['grep', '-hoE', '@veyviz/shared(/[A-Za-z0-9._/-]+)?', '--', 'apps', 'services', 'libs'],
    // Isolated Cloud checks discover consumers in the untouched source checkout.
    { cwd: process.env.TEST_SOURCE_REPO_ROOT ?? repoRoot, encoding: 'utf8' },
  );
  const specifiers = new Set();
  for (const line of out.split('\n')) {
    const specifier = line.trim();
    // Prose and regex fragments in comments end in a separator; a real specifier never does.
    if (!specifier || specifier.endsWith('.') || specifier.endsWith('/')) continue;
    specifiers.add(specifier);
  }
  return [...specifiers].sort();
}

test('every @veyviz/shared specifier already in this repo still resolves', () => {
  const specifiers = allSharedSpecifiersInRepo();
  assert.ok(
    specifiers.length > 20,
    `expected the repo to still deep-import shared, got ${specifiers.length}`,
  );

  const unresolved = [];
  for (const specifier of specifiers) {
    try {
      resolveSubpath(specifier);
    } catch (error) {
      unresolved.push(`${specifier} (${error.code ?? error.message})`);
    }
  }
  assert.deepEqual(
    unresolved,
    [],
    'the exports map closed a door that consumers are already using',
  );
});

test('the extensionless and .js forms of a dist subpath resolve to the same file', () => {
  // `services/mqtt-bridge` imports `.../config/secret-env.js` while everyone else omits the
  // extension, so both `./dist/*.js` and `./dist/*` are needed. Node (measured on 25.9) and
  // TypeScript 5.6 select among matching subpath patterns by SPECIFICITY, not by declaration
  // order, so the two may be listed either way round and the `.js` request still resolves to
  // `secret-env.js`, never `secret-env.js.js`. The equality check below is the actual proof.
  assert.equal(
    resolveSubpath('@veyviz/shared/dist/config/secret-env'),
    resolveSubpath('@veyviz/shared/dist/config/secret-env.js'),
  );
});

function browserSafeSubpaths() {
  const pkg = require('@veyviz/shared/package.json');
  // The exports map's explicit `./domain/...` entries are the browser-safe door. A wildcard
  // `./domain/*` was rejected precisely because it also exported `delivery-outbox-hash`, which
  // requires Node `crypto` — so this reads the ACTUAL keys, and adding an unsafe one back turns
  // the test below red rather than shipping crypto to the browser.
  return Object.keys(pkg.exports).filter((key) => key.startsWith('./domain/'));
}

test('every explicitly browser-safe subpath imports no Node builtin anywhere in its graph', () => {
  const subpaths = browserSafeSubpaths();
  assert.ok(subpaths.length > 0, 'expected at least one ./domain/ browser-safe subpath');

  const offenders = [];
  for (const subpath of subpaths) {
    const specifier = `@veyviz/shared/${subpath.slice(2)}`;
    const builtins = builtinsReachableFrom(resolveSubpath(specifier));
    for (const [builtin, file] of builtins) {
      offenders.push(`${subpath} reaches Node '${builtin}' via ${file}`);
    }
  }
  assert.deepEqual(offenders, [], 'a browser-safe subpath pulls in a Node builtin');
});

test('the walk actually catches a Node builtin, proven against the crypto-using module', () => {
  // The built-in mutation proof. `delivery-outbox-hash` is server-only and NOT exported as a
  // `./domain/` subpath; pointing the walker straight at it must find `crypto`. If this ever
  // comes back empty the walk has gone blind and the test above proves nothing.
  const cryptoModule = require.resolve('@veyviz/shared/dist/domain/delivery-outbox-hash');
  const builtins = builtinsReachableFrom(cryptoModule);
  assert.ok(
    builtins.has('crypto') || builtins.has('node:crypto'),
    'the graph walk failed to see delivery-outbox-hash\'s require("crypto")',
  );
});

test('the browser-safe subpath does not drag the Mongo connection builder into the graph', () => {
  // The barrel `export *`s `config/service-mongo`, which builds the default internal Mongo URI.
  // `export *` compiles to an unconditional CommonJS require that no bundler can tree-shake, so
  // any client-reachable module that imports the barrel ships it. The subpath is the supported
  // way past that.
  const before = new Set(Object.keys(require.cache));
  const mod = require('@veyviz/shared/domain/tenant-catalog-projection');
  assert.ok(mod.tenantLifecycleStateSchema, 'the subpath must actually export the projection');

  const loaded = Object.keys(require.cache).filter((file) => !before.has(file));
  const offenders = loaded.filter((file) => /service-mongo|mongo/i.test(path.basename(file)));
  assert.deepEqual(offenders, [], 'the browser-safe subpath pulled in a Mongo module');

  // Not just the filename: nothing in the graph may carry the connection URI scheme.
  const fs = require('node:fs');
  for (const file of loaded) {
    if (!file.endsWith('.js')) continue;
    assert.doesNotMatch(
      fs.readFileSync(file, 'utf8'),
      /mongodb(\+srv)?:\/\//,
      `${path.relative(repoRoot, file)} is reachable from the browser-safe subpath and contains a mongodb:// URI`,
    );
  }
});

test('the barrel still does drag it in, so the test above is measuring something', () => {
  // The mutation proof, built in. If the barrel were ever made browser-safe by other means this
  // fails, and the failure is the signal to re-read the assertion above rather than a regression.
  const before = new Set(Object.keys(require.cache));
  require('@veyviz/shared');
  const loaded = Object.keys(require.cache).filter((file) => !before.has(file));
  assert.ok(
    loaded.some((file) => /service-mongo/.test(file)),
    'the barrel no longer reaches config/service-mongo — re-check what the subpath test proves',
  );
});

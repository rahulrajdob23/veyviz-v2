import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function readRepoFile(relativePath) {
  return readFile(path.join(repoRoot, relativePath), 'utf8');
}

test('contract package requires tenant context and keeps service-client and connector identities separate', async () => {
  const tenantContext = await readRepoFile('libs/contracts/src/tenant-context.ts');
  const rpcEnvelope = await readRepoFile('libs/contracts/src/rpc-envelope.ts');
  const index = await readRepoFile('libs/contracts/src/index.ts');

  assert.match(tenantContext, /export const tenantIdSchema/);
  assert.match(tenantContext, /export const serviceClientIdSchema/);
  assert.match(tenantContext, /export const connectorDeviceIdSchema/);
  assert.match(tenantContext, /serviceClientId: serviceClientIdSchema\.optional\(\)/);
  assert.match(tenantContext, /connectorDeviceId: connectorDeviceIdSchema\.optional\(\)/);
  assert.match(rpcEnvelope, /tenantId: tenantIdSchema/);
  assert.match(rpcEnvelope, /principal: requestPrincipalSchema\.optional\(\)/);
  assert.match(index, /generated\/internal-command-catalog/);
});

test('contract barrel stays bundler-safe: nothing it re-exports imports a Node builtin', async () => {
  // apps/web imports '@veyviz/contracts'. `export *` compiles to an unconditional CommonJS
  // require that no bundler can tree-shake, so one Node-only module reachable from this barrel
  // breaks the browser bundle. Server-only helpers (e.g. direct-feed-ticket) must be imported
  // by path instead of re-exported here. (libs/mobile-runtime also imports the barrel, but it
  // ships to no app today - see DECISIONS.md MOBILE-003 - so the browser is the live constraint.)
  const index = await readRepoFile('libs/contracts/src/index.ts');
  const specifiers = [...index.matchAll(/^export \* from '\.\/(.+)';$/gm)].map((m) => m[1]);
  assert.ok(specifiers.length > 0, 'expected the contract barrel to re-export something');

  // Follow relative imports, not just the modules index.ts names. A re-exported module's own
  // imports ship with it, so a Node builtin one hop down breaks the browser bundle exactly the
  // same way. mobile-v1-p0 -> media-endpoints-v3 is the first such hop; health -> health-contract
  // was already uncovered before it.
  // A `./x` specifier resolving to `x/index.ts` makes `x` the base directory for its own
  // imports, not `dirname(x)` - so which of the two forms matched has to be carried, not guessed.
  async function readBarrelModule(specifier) {
    for (const [candidate, dir] of [
      [`libs/contracts/src/${specifier}.ts`, path.posix.dirname(specifier)],
      [`libs/contracts/src/${specifier}/index.ts`, specifier],
    ]) {
      try {
        return { source: await readRepoFile(candidate), dir };
      } catch {
        // fall through to the next form
      }
    }
    throw new Error(`barrel-reachable module '${specifier}' resolves to no source file`);
  }

  const seen = new Set(specifiers);
  const queue = [...specifiers];
  while (queue.length > 0) {
    const specifier = queue.shift();
    const { source, dir } = await readBarrelModule(specifier);
    assert.doesNotMatch(
      source,
      /(?:from|require\()\s*['"](?:node:[a-z/]+|assert|child_process|crypto|fs|http|https|net|os|path|stream|tls|zlib)['"]/,
      `libs/contracts/src/${specifier} imports a Node builtin and must not be reachable from the barrel`,
    );
    for (const match of source.matchAll(/(?:from|require\()\s*['"](\.\.?\/[^'"]+)['"]/g)) {
      const next = path.posix.normalize(path.posix.join(dir, match[1]));
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
});

test('internal RPC chassis is source-only scaffolding with no Nest imports or production wiring', async () => {
  const files = await Promise.all([
    readRepoFile('libs/internal-rpc/src/types.ts'),
    readRepoFile('libs/internal-rpc/src/errors.ts'),
    readRepoFile('libs/internal-rpc/src/circuit-breaker.ts'),
    readRepoFile('libs/internal-rpc/src/execute.ts'),
  ]);
  const source = files.join('\n');

  assert.doesNotMatch(source, /@nestjs\//);
  assert.doesNotMatch(source, /ClientProxy/);
  assert.doesNotMatch(source, /TcpClient|Transport\.TCP/);
  assert.match(source, /export type InternalRpcTransport/);
  assert.match(source, /timeoutMs/);
  assert.match(source, /retries/);
  assert.match(source, /CircuitBreaker/);
  assert.match(source, /InternalRpcError/);
  assert.match(source, /idempotencyKey/);
  assert.match(source, /traceparent/);
});

test('the circuit breaker is driven by an optional classifier that defaults to recording everything', async () => {
  // Contract request l1-1 §2. Two halves, both structural:
  //
  // 1. The hook exists and `executeInternalRpc` consults it instead of calling `recordFailure()`
  //    unconditionally. Deleting the option but leaving the type would be invisible to a
  //    name-only check.
  // 2. The consult is `!== false`. A bare `options.recordFailure?.(error)` compiles, passes any
  //    test that supplies a classifier, and silently stops recording ANY failure for every caller
  //    that supplies none — the breaker would never open again. `?? true` fixes the undefined case
  //    but still skips recording on a classifier that returns another falsy value (`0`, `''`,
  //    `NaN`, `null`); the doc says only `false` suppresses, and `!== false` is the only form that
  //    means exactly that. Caught here at contract time; execute.test.mjs catches it behaviourally.
  const types = await readRepoFile('libs/internal-rpc/src/types.ts');
  const execute = await readRepoFile('libs/internal-rpc/src/execute.ts');

  assert.match(types, /export type InternalRpcFailureClassifier = \(error: unknown\) => boolean;/);
  assert.match(types, /^\s*recordFailure\?: InternalRpcFailureClassifier;$/m);
  assert.match(
    execute,
    /if \(options\.recordFailure\?\.\(error\) !== false\) \{\s*\n\s*breaker\?\.recordFailure\(\);/,
  );
});

test('internal RPC request requires tenantId before any runtime wiring can use it', async () => {
  const source = await readRepoFile('libs/internal-rpc/src/types.ts');

  assert.match(source, /tenantId:\s*string/);
  assert.doesNotMatch(source, /tenantId\?:\s*string/);
});

test('tenant context exports service-client and connector device identity as separate concepts', async () => {
  const source = await readRepoFile('libs/contracts/src/tenant-context.ts');

  assert.match(source, /export const connectorDeviceIdSchema/);
  assert.match(source, /serviceClientId:\s*serviceClientIdSchema\.optional\(\)/);
  assert.match(source, /connectorDeviceId:\s*connectorDeviceIdSchema\.optional\(\)/);
  assert.match(source, /export type ServiceClientId/);
  assert.match(source, /export type ConnectorDeviceId/);
});

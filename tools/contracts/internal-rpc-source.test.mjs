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

  for (const specifier of specifiers) {
    const source = await Promise.any([
      readRepoFile(`libs/contracts/src/${specifier}.ts`),
      readRepoFile(`libs/contracts/src/${specifier}/index.ts`),
    ]);
    assert.doesNotMatch(
      source,
      /(?:from|require\()\s*['"](?:node:[a-z/]+|assert|child_process|crypto|fs|http|https|net|os|path|stream|tls|zlib)['"]/,
      `libs/contracts/src/${specifier} imports a Node builtin and must not be re-exported from the barrel`,
    );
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

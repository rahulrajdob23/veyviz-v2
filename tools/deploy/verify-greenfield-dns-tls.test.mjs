import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyGreenfieldDnsTls } from './verify-greenfield-dns-tls.mjs';

const input = {
  appDomain: 'app.customer.example', ingestDomain: 'ingest.customer.example',
  baseDomain: 'customer.example', appIp: '192.0.2.10', ingestIp: '192.0.2.20',
  nameServers: ['ns1.example-dns.test.', 'ns2.example-dns.test.'],
  runId: 'run-123', sourceCommit: 'a'.repeat(40), configDigest: 'sha256:' + 'b'.repeat(64),
};

function dependencies(overrides = {}) {
  return {
    resolveNs: async () => ['ns2.example-dns.test', 'ns1.example-dns.test'],
    resolve4: async (hostname) => ({
      'app.customer.example': ['192.0.2.10'],
      'ingest.customer.example': ['192.0.2.20'],
      'ns1.example-dns.test': ['198.51.100.1'],
      'ns2.example-dns.test': ['198.51.100.2'],
    })[hostname] ?? [],
    createResolver: () => ({
      setServers() {},
      resolve4: async (hostname) => hostname.startsWith('app.') ? ['192.0.2.10'] : ['192.0.2.20'],
    }),
    verifyTls: async (hostname) => ({ authorized: true, subject: hostname, validTo: 'future' }),
    checkHealth: async (url) => ({ ok: true, status: 200, url }),
    ...overrides,
  };
}

test('proves delegated authoritative A records, TLS, and app health', async () => {
  const result = await verifyGreenfieldDnsTls(input, dependencies());
  assert.equal(result.complete, true);
  assert.equal(result.authoritative.length, 2);
  assert.equal(result.health.status, 200);
  assert.deepEqual(result.expectedNameServers, ['ns1.example-dns.test', 'ns2.example-dns.test']);
});

test('fails when parent delegation omits a Terraform name server', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({ resolveNs: async () => ['ns1.example-dns.test'] })),
    /exact expected set/u,
  );
});

test('rejects extra delegated name servers and extra A records', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({
      resolveNs: async () => ['ns1.example-dns.test', 'ns2.example-dns.test', 'rogue.example-dns.test'],
    })),
    /exact expected set/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({
      resolve4: async (hostname) => hostname === 'app.customer.example'
        ? ['192.0.2.10', '192.0.2.99']
        : dependencies().resolve4(hostname),
    })),
    /resolve exactly/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({
      createResolver: () => ({
        setServers() {},
        resolve4: async (hostname) => hostname.startsWith('app.')
          ? ['192.0.2.10', '192.0.2.99']
          : ['192.0.2.20'],
      }),
    })),
    /authoritative name server/u,
  );
});
test('fails when public or authoritative A records disagree', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({
      resolve4: async (hostname) => hostname === 'app.customer.example' ? ['192.0.2.99'] :
        dependencies().resolve4(hostname),
    })),
    /does not resolve/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({
      createResolver: () => ({ setServers() {}, resolve4: async () => ['192.0.2.99'] }),
    })),
    /authoritative name server/u,
  );
});

test('fails when TLS or application health is unavailable', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({ verifyTls: async () => { throw new Error('TLS rejected'); } })),
    /TLS rejected/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(input, dependencies({ checkHealth: async () => ({ ok: false, status: 503 }) })),
    /HTTP 503/u,
  );
});
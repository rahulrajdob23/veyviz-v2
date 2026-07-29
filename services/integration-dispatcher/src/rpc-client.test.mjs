import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  createInternalRpcClient,
  createPacketDecoder,
  frameMessage,
  resolveTlsOptions,
} from './rpc-client.mjs';

/**
 * Stub Nest TCP server: same framing as `@nestjs/microservices` JsonSocket, same response envelope
 * as `ServerTCP.handleMessage` (`{ id, response, isDisposed }`, or `{ id, err }`).
 */
function startStubServer(handle) {
  const received = [];
  const server = net.createServer((socket) => {
    const decode = createPacketDecoder();
    const decoder = new StringDecoder('utf8');
    socket.on('data', (chunk) => {
      for (const packet of decode(decoder.write(chunk))) {
        received.push(packet);
        const reply = handle(packet, socket);
        if (reply !== undefined) {
          socket.write(frameMessage({ id: packet.id, ...reply }), 'utf8');
        }
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        received,
        close: () => new Promise((done) => server.close(done)),
      }),
    );
  });
}

function clientFor(port, overrides = {}) {
  return createInternalRpcClient({
    serviceLabel: 'stub service',
    hostEnvKeys: ['STUB_SERVICE_HOST'],
    portEnvKeys: ['STUB_SERVICE_PORT'],
    tlsEnvKeys: ['STUB_SERVICE_TLS_ENABLED'],
    tokenEnvKey: 'STUB_INTERNAL_SERVICE_TOKEN',
    defaultHost: '127.0.0.1',
    defaultPort: port,
    timeoutMs: 2000,
    env: {
      STUB_SERVICE_TLS_ENABLED: 'false',
      STUB_INTERNAL_SERVICE_TOKEN: 'stub-token',
      ...overrides,
    },
  });
}

test('frameMessage uses the JSON string length, not the byte length', () => {
  const framed = frameMessage({ ok: 'é' });
  const [length, body] = framed.split('#');
  assert.equal(Number(length), body.length);
  assert.notEqual(Number(length), Buffer.byteLength(body, 'utf8'));
});

test('createPacketDecoder reassembles split, batched, and multi-byte packets', () => {
  const decode = createPacketDecoder();
  const first = frameMessage({ id: '1', response: { value: 'héllo' } });
  const second = frameMessage({ id: '2', response: { value: 'b' } });
  const stream = first + second;

  assert.deepEqual(decode(stream.slice(0, 3)), []);
  const packets = decode(stream.slice(3));
  assert.equal(packets.length, 2);
  assert.equal(packets[0].response.value, 'héllo');
  assert.equal(packets[1].id, '2');
});

test('createPacketDecoder rejects a corrupted length prefix', () => {
  const decode = createPacketDecoder();
  assert.throws(() => decode('not-a-length#{}'), /corrupted internal rpc packet length/);
});

test('send delivers the nest envelope with the internal token and resolves the response', async () => {
  const server = await startStubServer((packet) => ({
    response: { data: [{ tenantId: 'kgf-studio', echo: packet.data.after }] },
    isDisposed: true,
  }));

  try {
    const result = await clientFor(server.port).send('topology.sync.changes', {
      tenantId: 'kgf-studio',
      after: '41',
      limit: 50,
    });

    assert.deepEqual(result, { data: [{ tenantId: 'kgf-studio', echo: '41' }] });
    assert.equal(server.received.length, 1);
    assert.deepEqual(server.received[0].pattern, { cmd: 'topology.sync.changes' });
    assert.equal(typeof server.received[0].id, 'string');
    assert.equal(server.received[0].data.internalToken, 'stub-token');
    assert.equal(server.received[0].data.tenantId, 'kgf-studio');
  } finally {
    await server.close();
  }
});

test('send rejects when the owner answers with an rpc error', async () => {
  const server = await startStubServer(() => ({
    err: { statusCode: 403, message: 'invalid internal token for topology service' },
    isDisposed: true,
  }));

  try {
    await assert.rejects(
      clientFor(server.port).send('topology.sync.changes', { tenantId: 'kgf-studio' }),
      /invalid internal token for topology service/,
    );
  } finally {
    await server.close();
  }
});

test('send rejects when the owner never answers', async () => {
  const server = await startStubServer(() => undefined);

  try {
    const client = createInternalRpcClient({
      serviceLabel: 'stub service',
      tokenEnvKey: 'STUB_INTERNAL_SERVICE_TOKEN',
      tlsEnvKeys: ['STUB_SERVICE_TLS_ENABLED'],
      defaultHost: '127.0.0.1',
      defaultPort: server.port,
      timeoutMs: 150,
      env: { STUB_SERVICE_TLS_ENABLED: 'false', STUB_INTERNAL_SERVICE_TOKEN: 'stub-token' },
    });
    await assert.rejects(client.send('topology.sync.changes', {}), /timed out after 150ms/);
  } finally {
    await server.close();
  }
});

test('send fails closed when the internal token is not configured', async () => {
  const server = await startStubServer(() => ({ response: {}, isDisposed: true }));

  try {
    const client = clientFor(server.port, { STUB_INTERNAL_SERVICE_TOKEN: '' });
    await assert.rejects(
      client.send('topology.sync.changes', {}),
      /STUB_INTERNAL_SERVICE_TOKEN is required/,
    );
    assert.equal(server.received.length, 0);
  } finally {
    await server.close();
  }
});

test('send reads the internal token from a mounted file when one is configured', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veyviz-rpc-'));
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'file-token\n');
  const server = await startStubServer(() => ({ response: { ok: true }, isDisposed: true }));

  try {
    await clientFor(server.port, { STUB_INTERNAL_SERVICE_TOKEN_FILE: tokenFile }).send('cmd', {});
    assert.equal(server.received[0].data.internalToken, 'file-token');
  } finally {
    await server.close();
  }
});

test('tls is on unless explicitly disabled and fails closed without the internal CA', () => {
  assert.equal(
    resolveTlsOptions(
      { tlsEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED'] },
      {
        TOPOLOGY_SERVICE_TLS_ENABLED: 'false',
      },
    ),
    undefined,
  );

  assert.throws(
    () =>
      resolveTlsOptions(
        { tlsEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED'] },
        {
          INTERNAL_SERVICE_CA_CERT_FILE: join(tmpdir(), 'veyviz-missing-ca.crt'),
        },
      ),
    /INTERNAL_SERVICE_CA_CERT_FILE is missing or unreadable/,
  );

  const dir = mkdtempSync(join(tmpdir(), 'veyviz-ca-'));
  const caFile = join(dir, 'internal-http-ca.crt');
  writeFileSync(caFile, 'ca-material');
  const options = resolveTlsOptions(
    { tlsEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED'], servername: 'topology-service' },
    { INTERNAL_SERVICE_CA_CERT_FILE: caFile, TOPOLOGY_SERVICE_TLS_ENABLED: 'true' },
  );
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.servername, 'topology-service');
  assert.equal(options.minVersion, 'TLSv1.2');
  assert.equal(options.ca[0].toString(), 'ca-material');
});

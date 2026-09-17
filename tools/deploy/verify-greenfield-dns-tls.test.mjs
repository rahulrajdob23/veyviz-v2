import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  INGEST_PROTECTED_CANARY,
  inspectTlsServerCertificate,
  probeIngestNoClientRejection,
  validateNoClientProof,
  verifyGreenfieldDnsTls,
  verifyIngestNoClientRejection,
  verifyIngestValidClientRequest,
} from './verify-greenfield-dns-tls.mjs';

const input = {
  appDomain: 'app.customer.example',
  ingestDomain: 'ingest.customer.example',
  baseDomain: 'customer.example',
  appIp: '192.0.2.10',
  ingestIp: '192.0.2.20',
  nameServers: ['ns1.example-dns.test.', 'ns2.example-dns.test.'],
  runId: 'run-123',
  sourceCommit: 'a'.repeat(40),
  configDigest: 'sha256:' + 'b'.repeat(64),
};

function dependencies(overrides = {}) {
  return {
    resolveNs: async () => ['ns2.example-dns.test', 'ns1.example-dns.test'],
    resolve4: async (hostname) =>
      ({
        'app.customer.example': ['192.0.2.10'],
        'ingest.customer.example': ['192.0.2.20'],
        'ns1.example-dns.test': ['198.51.100.1'],
        'ns2.example-dns.test': ['198.51.100.2'],
      })[hostname] ?? [],
    createResolver: () => ({
      setServers() {},
      resolve4: async (hostname) => (hostname.startsWith('app.') ? ['192.0.2.10'] : ['192.0.2.20']),
    }),
    verifyApplicationTls: async (hostname) => ({
      authorized: true,
      subject: hostname,
      validTo: 'future',
      handshakeCompleted: true,
    }),
    inspectIngestServerCertificate: async (hostname) => ({
      authorized: true,
      subject: hostname,
      validTo: 'future',
      handshakeCompleted: false,
      peerRejectedBeforeHandshakeCompletion: true,
    }),
    verifyIngestNoClient: async () => ({
      rejected: true,
      serverCertificateValidated: true,
      rejectionCode: 'CLIENT_CERTIFICATE_REQUIRED',
    }),
    checkHealth: async (url) => ({ ok: true, status: 200, url }),
    ...overrides,
  };
}

const trustedCertificate = {
  subject: { CN: 'ingest.customer.example' },
  subjectaltname: 'DNS:ingest.customer.example',
  valid_from: 'Jan 1 00:00:00 2026 GMT',
  valid_to: 'Jan 1 00:00:00 2027 GMT',
  fingerprint256: 'AA:BB',
};

function fakeTlsConnect(behavior, { onWrite } = {}) {
  return (options) => {
    const socket = new EventEmitter();
    socket.authorized = true;
    socket.getPeerCertificate = () => trustedCertificate;
    socket.end = () => {};
    socket.destroy = () => {};
    socket.write = (value) => {
      onWrite?.({ options, socket, value });
      return true;
    };
    queueMicrotask(() => behavior({ options, socket }));
    return socket;
  };
}

test('proves delegated authoritative A records, TLS, and app health', async () => {
  const result = await verifyGreenfieldDnsTls(input, dependencies());
  assert.equal(result.complete, false);
  assert.equal(result.authoritative.length, 2);
  assert.equal(result.health.status, 200);
  assert.equal(result.tls.app.authorized, true);
  assert.equal(result.tls.ingest.serverCertificate.authorized, true);
  assert.equal(result.tls.ingest.noClientCertificate.rejected, true);
  assert.equal(result.tls.ingest.validClientCertificate.attempted, false);
  assert.equal(result.validClientProven, false);
  assert.equal(result.applicationRouteProven, false);
  assert.deepEqual(result.applicationRoute, {
    method: 'GET',
    path: '/ingest-api/api/topology/snapshot',
    proven: false,
  });
  assert.equal(result.tls.ingest.validClientCertificate.path, '/ingest-api/api/topology/snapshot');
  assert.deepEqual(result.expectedNameServers, ['ns1.example-dns.test', 'ns2.example-dns.test']);
});

test('represents valid-client application proof separately from expected no-client rejection', async () => {
  const result = await verifyGreenfieldDnsTls(
    {
      ...input,
      clientCertPath: 'operator-private-cert',
      clientKeyPath: 'operator-private-key',
    },
    dependencies({
      verifyIngestValidClient: async (request) => ({
        attempted: true,
        proven: true,
        method: INGEST_PROTECTED_CANARY.method,
        path: request.path ?? INGEST_PROTECTED_CANARY.path,
        status: 200,
        requestId: 'request-123',
        bodySha256: 'c'.repeat(64),
      }),
    }),
  );

  assert.equal(result.complete, true);
  assert.equal(result.tls.ingest.noClientCertificate.rejected, true);
  assert.equal(result.tls.ingest.validClientCertificate.proven, true);
  assert.equal(result.validClientProven, true);
  assert.equal(result.applicationRouteProven, true);
  assert.deepEqual(result.applicationRoute, {
    method: 'GET',
    path: '/ingest-api/api/topology/snapshot',
    proven: true,
  });
  assert.equal(result.tls.ingest.validClientCertificate.path, '/ingest-api/api/topology/snapshot');
  assert.equal(result.complete, true);
});

test('refuses an operator-supplied ingest canary path', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      {
        ...input,
        ingestCanaryPath: '/api/healthz',
      },
      dependencies(),
    ),
    /fixed to the approved protected application route/u,
  );
});

test('fails when parent delegation omits a Terraform name server', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({ resolveNs: async () => ['ns1.example-dns.test'] }),
    ),
    /exact expected set/u,
  );
});

test('rejects extra delegated name servers and extra A records', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        resolveNs: async () => [
          'ns1.example-dns.test',
          'ns2.example-dns.test',
          'rogue.example-dns.test',
        ],
      }),
    ),
    /exact expected set/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        resolve4: async (hostname) =>
          hostname === 'app.customer.example'
            ? ['192.0.2.10', '192.0.2.99']
            : dependencies().resolve4(hostname),
      }),
    ),
    /resolve exactly/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        createResolver: () => ({
          setServers() {},
          resolve4: async (hostname) =>
            hostname.startsWith('app.') ? ['192.0.2.10', '192.0.2.99'] : ['192.0.2.20'],
        }),
      }),
    ),
    /authoritative name server/u,
  );
});
test('fails when public or authoritative A records disagree', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        resolve4: async (hostname) =>
          hostname === 'app.customer.example' ? ['192.0.2.99'] : dependencies().resolve4(hostname),
      }),
    ),
    /does not resolve/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        createResolver: () => ({ setServers() {}, resolve4: async () => ['192.0.2.99'] }),
      }),
    ),
    /authoritative name server/u,
  );
});

test('fails when TLS or application health is unavailable', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        verifyApplicationTls: async () => {
          throw new Error('TLS rejected');
        },
      }),
    ),
    /TLS rejected/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({ checkHealth: async () => ({ ok: false, status: 503 }) }),
    ),
    /HTTP 503/u,
  );
});

test('fails when ingest listener times out or refuses before presenting its server certificate', async () => {
  for (const message of ['TLS timeout', 'ECONNREFUSED']) {
    await assert.rejects(
      verifyGreenfieldDnsTls(
        input,
        dependencies({
          inspectIngestServerCertificate: async () => {
            throw new Error(message);
          },
        }),
      ),
      new RegExp(message, 'u'),
    );
  }
});

test('fails closed on wrong ingest hostname or a no-client request that reaches HTTP', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({
        inspectIngestServerCertificate: async () => {
          throw new Error('Hostname/IP does not match certificate altnames');
        },
      }),
    ),
    /does not match certificate/u,
  );
  await assert.rejects(
    verifyGreenfieldDnsTls(
      input,
      dependencies({ verifyIngestNoClient: async () => ({ rejected: false }) }),
    ),
    /accepted a protected request without a client certificate/u,
  );
});

test('fails when supplied valid-client material cannot reach an authorized application route', async () => {
  await assert.rejects(
    verifyGreenfieldDnsTls(
      {
        ...input,
        clientCertPath: 'operator-private-cert',
        clientKeyPath: 'operator-private-key',
      },
      dependencies({
        verifyIngestValidClient: async () => ({ attempted: true, proven: false, status: 403 }),
      }),
    ),
    /HTTP 403/u,
  );
});

test('low-level ingest certificate inspection accepts a trusted hostname before mTLS rejection', async () => {
  const result = await inspectTlsServerCertificate('ingest.customer.example', {
    connect: fakeTlsConnect(({ options, socket }) => {
      assert.equal(options.checkServerIdentity(options.servername, trustedCertificate), undefined);
      const error = new Error('client certificate required');
      error.code = 'ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED';
      socket.emit('error', error);
    }),
  });

  assert.equal(result.authorized, true);
  assert.equal(result.handshakeCompleted, false);
  assert.equal(result.peerRejectedBeforeHandshakeCompletion, true);
});

test('low-level ingest certificate inspection fails on wrong hostname, refusal, and timeout', async () => {
  await assert.rejects(
    inspectTlsServerCertificate('wrong.customer.example', {
      connect: fakeTlsConnect(({ options, socket }) => {
        socket.emit('error', options.checkServerIdentity(options.servername, trustedCertificate));
      }),
    }),
    /does not match certificate/u,
  );
  await assert.rejects(
    inspectTlsServerCertificate('ingest.customer.example', {
      connect: fakeTlsConnect(({ socket }) => {
        const error = new Error('connect refused');
        error.code = 'ECONNREFUSED';
        socket.emit('error', error);
      }),
    }),
    /connect refused/u,
  );
  await assert.rejects(
    inspectTlsServerCertificate('ingest.customer.example', {
      connect: fakeTlsConnect(() => {}),
      timeoutMs: 5,
    }),
    /TLS timeout/u,
  );
});

test('low-level no-client probe accepts only rejection after server identity validation', async () => {
  const rejected = await verifyIngestNoClientRejection('ingest.customer.example', {
    connect: fakeTlsConnect(
      ({ options, socket }) => {
        assert.equal(
          options.checkServerIdentity(options.servername, trustedCertificate),
          undefined,
        );
        socket.emit('secureConnect');
      },
      {
        onWrite: ({ socket }) => {
          const error = new Error('client certificate required');
          error.code = 'ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED';
          queueMicrotask(() => socket.emit('error', error));
        },
      },
    ),
  });
  assert.equal(rejected.rejected, true);
  assert.equal(rejected.serverCertificateValidated, true);
  assert.equal(rejected.handshakeCompleted, true);
  assert.equal(rejected.requestWritten, true);

  await assert.rejects(
    verifyIngestNoClientRejection('ingest.customer.example', {
      connect: fakeTlsConnect(
        ({ options, socket }) => {
          assert.equal(
            options.checkServerIdentity(options.servername, trustedCertificate),
            undefined,
          );
          socket.emit('secureConnect');
        },
        {
          onWrite: ({ socket }) =>
            queueMicrotask(() => socket.emit('data', Buffer.from('HTTP/1.1 401'))),
        },
      ),
    }),
    /returned HTTP bytes without a client certificate/u,
  );

  for (const terminalEvent of ['end', 'close']) {
    await assert.rejects(
      verifyIngestNoClientRejection('ingest.customer.example', {
        connect: fakeTlsConnect(
          ({ options, socket }) => {
            assert.equal(
              options.checkServerIdentity(options.servername, trustedCertificate),
              undefined,
            );
            socket.emit('secureConnect');
          },
          {
            onWrite: ({ socket }) => queueMicrotask(() => socket.emit(terminalEvent)),
          },
        ),
      }),
      /closed without an explicit client-certificate TLS alert/u,
    );
  }

  await assert.rejects(
    verifyIngestNoClientRejection('ingest.customer.example', {
      connect: fakeTlsConnect(({ options, socket }) => {
        assert.equal(
          options.checkServerIdentity(options.servername, trustedCertificate),
          undefined,
        );
        socket.emit('close');
      }),
    }),
    /closed without an explicit client-certificate TLS alert/u,
  );

  await assert.rejects(
    verifyIngestNoClientRejection('ingest.customer.example', {
      connect: fakeTlsConnect(
        ({ options, socket }) => {
          assert.equal(
            options.checkServerIdentity(options.servername, trustedCertificate),
            undefined,
          );
          socket.emit('secureConnect');
        },
        {
          onWrite: ({ socket }) => {
            const error = new Error('connection reset');
            error.code = 'ECONNRESET';
            queueMicrotask(() => socket.emit('error', error));
          },
        },
      ),
    }),
    /connection reset/u,
  );
});

test('Google provider close is accepted only with fresh certificate-specific edge evidence', () => {
  const now = Date.parse('2026-08-31T13:20:00Z');
  const proof = {
    schemaVersion: 1,
    complete: true,
    hostname: input.ingestDomain,
    runId: input.runId,
    sourceCommit: input.sourceCommit,
    configDigest: input.configDigest,
    probe: {
      startedAt: '2026-08-31T13:19:30Z',
      completedAt: '2026-08-31T13:19:31Z',
      serverCertificateValidated: true,
      handshakeCompleted: true,
      requestWritten: true,
      responseBytes: 0,
      transportOutcome: 'provider-abrupt-close',
      rejectionCode: 'TLS_CLOSED_WITHOUT_ALERT',
    },
    provider: {
      kind: 'google-cloud-load-balancer-log',
      project: 'customer-staging',
      forwardingRule: 'customer-staging-ingest-https',
      statusDetails: 'client_cert_not_provided',
      timestamp: '2026-08-31T13:19:32Z',
    },
  };
  const expected = {
    hostname: input.ingestDomain,
    runId: input.runId,
    sourceCommit: input.sourceCommit,
    configDigest: input.configDigest,
    gcpProject: 'customer-staging',
    ingestForwardingRule: 'customer-staging-ingest-https',
  };
  const result = validateNoClientProof(proof, expected, { now: () => now });
  assert.equal(result.rejected, true);
  assert.equal(result.rejectionCode, 'client_cert_not_provided');
  assert.equal(result.evidenceSource, 'google-cloud-load-balancer-log');

  for (const mutate of [
    (candidate) => (candidate.probe.responseBytes = 1),
    (candidate) => (candidate.provider.statusDetails = 'backend_connection_closed'),
    (candidate) => (candidate.provider.forwardingRule = 'another-edge'),
    (candidate) => (candidate.provider.timestamp = '2026-08-31T13:00:00Z'),
  ]) {
    const candidate = structuredClone(proof);
    mutate(candidate);
    assert.throws(() => validateNoClientProof(candidate, expected, { now: () => now }));
  }
});

test('silent provider close becomes a bounded candidate, while ordinary failures still throw', async () => {
  const times = [Date.parse('2026-08-31T13:19:30Z'), Date.parse('2026-08-31T13:19:31Z')];
  const candidate = await probeIngestNoClientRejection('ingest.customer.example', {
    now: () => times.shift(),
    connect: fakeTlsConnect(
      ({ options, socket }) => {
        assert.equal(
          options.checkServerIdentity(options.servername, trustedCertificate),
          undefined,
        );
        socket.emit('secureConnect');
      },
      { onWrite: ({ socket }) => queueMicrotask(() => socket.emit('close')) },
    ),
  });
  assert.equal(candidate.providerLogRequired, true);
  assert.equal(candidate.transportOutcome, 'provider-abrupt-close');
  assert.equal(candidate.serverCertificateValidated, true);
  assert.equal(candidate.responseBytes, 0);

  await assert.rejects(
    probeIngestNoClientRejection('ingest.customer.example', {
      connect: fakeTlsConnect(({ socket }) => {
        const error = new Error('connect refused');
        error.code = 'ECONNREFUSED';
        socket.emit('error', error);
      }),
    }),
    /connect refused/u,
  );
});

test('valid-client probe never exposes operator-private certificate paths', async () => {
  const privateCertPath = 'C:/operator-private/ai-client-certificate.pem';
  const privateKeyPath = 'C:/operator-private/ai-client-key.pem';
  await assert.rejects(
    verifyIngestValidClientRequest({
      hostname: 'ingest.customer.example',
      clientCertPath: privateCertPath,
      clientKeyPath: privateKeyPath,
    }),
    (error) => {
      assert.match(error.message, /operator-private client certificate or key could not be read/u);
      assert.doesNotMatch(error.message, /C:|ai-client/u);
      return true;
    },
  );
});

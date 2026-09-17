import assert from 'node:assert/strict';
import test from 'node:test';
import tls from 'node:tls';
import forge from '../../node_modules/.pnpm/node-forge@1.3.3/node_modules/node-forge/lib/index.js';

let fixture;

function issueCertificate({ commonName, issuer, serverNames, client = false, ca = false }) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = keys.publicKey;
  certificate.serialNumber = String(issueCertificate.serial++).padStart(2, '0');
  certificate.validity.notBefore = new Date(Date.now() - 60_000);
  certificate.validity.notAfter = new Date(Date.now() + 86_400_000);
  certificate.setSubject([{ name: 'commonName', value: commonName }]);
  certificate.setIssuer(
    issuer?.certificate.subject.attributes ?? [{ name: 'commonName', value: commonName }],
  );
  const extensions = [
    { name: 'basicConstraints', cA: ca },
    ca
      ? { name: 'keyUsage', keyCertSign: true, cRLSign: true }
      : { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
  ];
  if (serverNames) {
    extensions.push({
      name: 'subjectAltName',
      altNames: serverNames.map((value) => ({ type: 2, value })),
    });
    extensions.push({ name: 'extKeyUsage', serverAuth: true });
  }
  if (client) extensions.push({ name: 'extKeyUsage', clientAuth: true });
  certificate.setExtensions(extensions);
  certificate.sign(issuer?.keys.privateKey ?? keys.privateKey, forge.md.sha256.create());
  return {
    certificate,
    keys,
    cert: forge.pki.certificateToPem(certificate),
    key: forge.pki.privateKeyToPem(keys.privateKey),
  };
}
issueCertificate.serial = 1;

async function attemptTls({ client, servername }) {
  let accepted = false;
  const server = tls.createServer(
    {
      cert: fixture.server.cert,
      key: fixture.server.key,
      ca: fixture.rootCa,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    },
    (socket) => {
      accepted = socket.authorized;
      socket.end('accepted');
    },
  );
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('tlsClientError', () => {});
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();

  let error;
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve();
    };
    const options = {
      host: '127.0.0.1',
      port,
      servername,
      ca: fixture.rootCa,
      rejectUnauthorized: true,
    };
    if (client) {
      options.cert = client.cert;
      options.key = client.key;
    }
    const socket = tls.connect(options, () => {
      if (!socket.authorized) {
        error = socket.authorizationError;
        finish();
      }
    });
    const timer = setTimeout(() => {
      error = new Error('TLS handshake timed out');
      finish();
    }, 3000);
    socket.once('error', (value) => {
      error = value;
      finish();
    });
    socket.once('data', finish);
    socket.once('close', finish);
  });
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
  return { accepted, error };
}

test.before(() => {
  const root = issueCertificate({ commonName: 'Pack B Device Root', ca: true });
  const rogueRoot = issueCertificate({ commonName: 'Pack B Rogue Root', ca: true });
  fixture = {
    rootCa: root.cert,
    server: issueCertificate({
      commonName: 'stream-ingest.veyviz.com',
      issuer: root,
      serverNames: ['stream-ingest.veyviz.com', 'mqtt-ingest.veyviz.com', 'turn.veyviz.com'],
    }),
    device: issueCertificate({ commonName: 'device-pack-b-valid', issuer: root, client: true }),
    rogue: issueCertificate({
      commonName: 'device-pack-b-rogue',
      issuer: rogueRoot,
      client: true,
    }),
  };
});

for (const service of [
  ['RTSPS', 'stream-ingest.veyviz.com'],
  ['MQTTS', 'mqtt-ingest.veyviz.com'],
]) {
  test(`${service[0]} denies a missing client certificate`, async () => {
    const result = await attemptTls({ servername: service[1] });
    assert.equal(result.accepted, false);
    assert.ok(result.error, 'TLS handshake must fail closed without a client certificate');
  });

  test(`${service[0]} denies a client certificate from an untrusted issuer`, async () => {
    const result = await attemptTls({ client: fixture.rogue, servername: service[1] });
    assert.equal(result.accepted, false);
  });

  test(`${service[0]} accepts a correctly issued device certificate`, async () => {
    const result = await attemptTls({ client: fixture.device, servername: service[1] });
    assert.equal(result.error, undefined);
    assert.equal(result.accepted, true);
  });
}

test('media certificate SANs verify every public service name', async () => {
  for (const servername of [
    'stream-ingest.veyviz.com',
    'mqtt-ingest.veyviz.com',
    'turn.veyviz.com',
  ]) {
    const result = await attemptTls({ client: fixture.device, servername });
    assert.equal(result.error, undefined, `${servername} must match the server certificate SAN`);
    assert.equal(result.accepted, true);
  }
});

test('media certificate hostname verification rejects an unrelated DNS name', async () => {
  const result = await attemptTls({
    client: fixture.device,
    servername: 'not-media.veyviz.com',
  });
  assert.equal(result.accepted, false);
  assert.match(result.error?.message ?? '', /not cert's altnames|hostname\/ip does not match/iu);
});

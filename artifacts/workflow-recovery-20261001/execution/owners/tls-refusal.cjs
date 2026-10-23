const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const tls = require('node:tls');
async function main() {
  const results = [];
  const certificatePath = path.join(__dirname, 'tls-local-test.crt');
  const ca = fs.readFileSync(certificatePath), key = fs.readFileSync(path.join(__dirname, 'tls-local-test.key'));
  const server = tls.createServer({ cert: ca, key }, (socket) => socket.end());
  server.on('tlsClientError', () => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const service of ['lpr', 'watchlist', 'recordings']) {
      const modulePath = path.join(process.cwd(), `services/${service}/dist/common/internal-tcp-client.js`);
      process.env.NODE_ENV = 'development';
      process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
      process.env.INTERNAL_SERVICE_CA_CERT_FILE = path.join(__dirname, 'missing-local-test-ca.crt');
      delete require.cache[require.resolve(modulePath)];
      let factory = require(modulePath).createInternalTcpClient;
      assert.throws(() => factory({ hostEnvKeys: [], portEnvKeys: [], defaultHost: 'localhost' }), /missing or unreadable/);
      results.push(`${service}: non-test missing CA refuses client creation`);
      for (const [name, caPath, servername, shouldReject] of [
        ['valid', certificatePath, 'localhost', false],
        ['wrong-ca', path.join(__dirname, 'tls-wrong-ca.crt'), 'localhost', true],
        ['wrong-server-name', certificatePath, 'incorrect.local.test', true],
      ]) {
        process.env.INTERNAL_SERVICE_CA_CERT_FILE = caPath;
        delete require.cache[require.resolve(modulePath)];
        factory = require(modulePath).createInternalTcpClient;
        const client = factory({ hostEnvKeys: [], portEnvKeys: [], defaultHost: '127.0.0.1', defaultPort: server.address().port, tlsServername: servername });
        const options = client.tlsOptions ?? client.options?.tlsOptions;
        assert.equal(options.rejectUnauthorized, true); assert.equal(options.minVersion, 'TLSv1.2'); assert.equal(options.servername, servername);
        const attempt = new Promise((resolve, reject) => {
          const socket = tls.connect({ ...options, host: '127.0.0.1', port: server.address().port }, () => { socket.destroy(); resolve(); });
          socket.once('error', reject);
          socket.setTimeout(2000, () => { socket.destroy(); reject(new Error('TLS fixture timeout')); });
        });
        if (shouldReject) await assert.rejects(attempt); else await attempt;
        await client.close();
        results.push(`${service}: real TLS handshake ${name} ${shouldReject ? 'rejected' : 'accepted'}`);
      }
    }
    const evidence = { status: 'PASS', capturedAt: new Date().toISOString(), disposableLocalCertificates: true, results };
    fs.writeFileSync(path.join(__dirname, 'tls-refusal.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(JSON.stringify(evidence, null, 2));
  } finally { await new Promise((resolve) => server.close(resolve)); }
}
main().catch((error) => { console.error(error.stack); process.exitCode = 1; });

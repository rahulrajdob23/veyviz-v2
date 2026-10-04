'use strict';
// Controlled external worker transport fixture. No connector credentials are provisioned here.
const assert = require('node:assert/strict'), http = require('node:http'), https = require('node:https');
const { createHmac, timingSafeEqual, createHash } = require('node:crypto');
const readline = require('node:readline');
let config, association, server, cursor = '0', serial = Promise.resolve();
const seen = new Set();
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
async function pull(origin) {
  const response = await new Promise((resolve, reject) => {
    const request = https.request({ host: 'localhost', port: config.httpsPort,
      path: `/api/topology/changes?after=${encodeURIComponent(cursor)}`, method: 'GET',
      cert: config.workerCertificate, key: config.workerKey, ca: config.serverCa, rejectUnauthorized: true }, res => {
      const bytes = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 2 * 1024 * 1024) request.destroy(new Error('worker_response_budget')); else bytes.push(chunk); });
      res.on('end', () => { try { assert.equal(res.statusCode, 200); resolve(JSON.parse(Buffer.concat(bytes))); } catch (error) { reject(error); } });
    });
    request.setTimeout(7000, () => request.destroy(new Error('worker_https_timeout')));
    request.on('error', reject); request.end();
  });
  cursor = response.data.nextCursor;
  const data = { receivedCursor: cursor, eventIds: response.data.changes.map(x => x.eventId), at: new Date().toISOString(), origin };
  emit({ kind: 'pull', data }); return response.data;
}
function queuedPull(origin) { const task = serial.then(() => pull(origin)); serial = task.catch(() => undefined); return task; }
async function start(raw) {
  const allowed = ['operation','httpsPort','workerCertificate','workerKey','serverCa','relayKeyHex','association'];
  assert.deepEqual(Object.keys(raw).sort(), allowed.sort());
  config = raw; association = raw.association;
  assert.equal(Object.keys(process.env).filter(key => /TOKEN|SECRET|PASSWORD|CONNECTOR/i.test(key)).length, 0);
  server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST'); assert.equal(req.url, '/v1/wake');
      const parts = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert(size <= 2048); parts.push(chunk); }
      const bytes = Buffer.concat(parts), key = Buffer.from(config.relayKeyHex, 'hex');
      const supplied = Buffer.from(String(req.headers['x-veyviz-relay-signature'] ?? ''));
      const expected = Buffer.from(createHmac('sha256', key).update(bytes).digest('hex'));
      assert(supplied.length === expected.length && timingSafeEqual(supplied, expected));
      const body = JSON.parse(bytes);
      assert.deepEqual(Object.keys(body).sort(), ['schemaVersion','association','mqttReady','createdAt','nonce'].sort());
      assert.equal(body.schemaVersion, 'veyviz.ai-local-wake.v1.target'); assert.deepEqual(body.association, association);
      assert(!seen.has(body.nonce)); seen.add(body.nonce);
      emit({ kind: 'relay_payload', fields: Object.keys(body).sort(), sha256: createHash('sha256').update(bytes).digest('hex'), credentialsAbsent: true });
      await queuedPull('authenticated_native_courier_child_worker');
      res.writeHead(204, { 'X-Veyviz-Relay-Ack': createHmac('sha256', key).update(Buffer.concat([bytes, Buffer.from(':ack')])).digest('hex') }); res.end();
    } catch (error) { res.writeHead(403); res.end(); emit({ kind: 'relay_refusal', error: error.name }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  emit({ kind: 'ready', relayPort: server.address().port, provisionedFields: allowed.filter(x => x !== 'operation'), connectorCredentialsAbsent: true,
    secretEnvironmentAbsent: true, workerPid: process.pid });
}
const input = readline.createInterface({ input: process.stdin });
let commands = Promise.resolve();
input.on('line', line => {
  commands = commands.then(async () => {
    const command = JSON.parse(line);
    if (!config) { assert.equal(command.operation, 'start'); await start(command); return; }
    if (command.operation === 'poll') {
      try { const data = await queuedPull(command.origin); emit({ kind:'reply', id:command.id, data }); }
      catch (error) { emit({ kind:'reply', id:command.id, error:error.name }); }
    } else if (command.operation === 'rotate') { association = command.association; emit({ kind:'rotated' }); }
    else if (command.operation === 'stop') {
      await serial; server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
      emit({ kind:'closed' }); input.close(); process.stdin.destroy();
    } else throw new Error('worker_command_invalid');
  }).catch(error => { emit({ kind:'fatal', error:error.name }); process.exitCode=1; if (server) server.closeAllConnections(); input.close(); process.stdin.destroy(); });
});

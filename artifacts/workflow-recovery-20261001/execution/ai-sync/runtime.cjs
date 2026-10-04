'use strict';
// Fixture plumbing only. Every product response comes from the compiled owners.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const https = require('node:https');
const { randomUUID, createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
const load = (service, file) => require(path.join(root, 'services', service, 'dist', file));
const sourceFiles = new Set();
function product(service, file) {
  sourceFiles.add(`services/${service}/src/${file.replace(/\.js$/, '.ts')}`);
  sourceFiles.add(`services/${service}/dist/${file}`);
  return load(service, file);
}
function hashes() {
  const artifactFiles = fs.readdirSync(__dirname).filter((name) => name.endsWith('.cjs')).map((name) => `artifacts/workflow-recovery-20261001/execution/ai-sync/${name}`);
  const entries = [...sourceFiles, 'libs/contracts/src/ai-wakeup-v1.ts', ...artifactFiles].sort();
  return Object.fromEntries(entries.map((p) => [p, createHash('sha256').update(fs.readFileSync(path.join(root, p))).digest('hex')]));
}
function deadline(promise, label, ms = 20000) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline:${label}`)), ms); })]).finally(() => clearTimeout(timer));
}
async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((e) => e ? reject(e) : resolve()));
  return port;
}
async function tcpOwner(controllers, providers, port, filter) {
  const { Module } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { Transport } = require('@nestjs/microservices');
  class FixtureModule {}
  Module({ controllers, providers })(FixtureModule);
  const app = await deadline(NestFactory.createMicroservice(FixtureModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false }), 'owner_create');
  if (filter) app.useGlobalFilters(filter);
  await deadline(app.init(), 'owner_init');
  // Native TCP error listener makes EACCES/EPERM visible instead of hanging.
  await deadline(Promise.race([app.listen(), new Promise((_, reject) => app.server.server.once('error', reject))]), 'owner_listen');
  return app;
}
function serverPki() {
  const forge = require('node-forge');
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const ca = forge.pki.createCertificate();
  ca.publicKey = keys.publicKey; ca.serialNumber = '01';
  ca.validity.notBefore = new Date(Date.now() - 60000); ca.validity.notAfter = new Date(Date.now() + 86400000);
  ca.setSubject([{ name: 'commonName', value: 'owned-ai-sync-loopback-ca' }]); ca.setIssuer(ca.subject.attributes);
  ca.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true }, { name: 'subjectKeyIdentifier' }, { name: 'authorityKeyIdentifier', keyIdentifier: true }]);
  ca.sign(keys.privateKey, forge.md.sha256.create());
  const leafKeys = forge.pki.rsa.generateKeyPair(2048);
  const leaf = forge.pki.createCertificate();
  leaf.publicKey = leafKeys.publicKey; leaf.serialNumber = '02';
  leaf.validity.notBefore = ca.validity.notBefore; leaf.validity.notAfter = ca.validity.notAfter;
  leaf.setSubject([{ name: 'commonName', value: '127.0.0.1' }]); leaf.setIssuer(ca.subject.attributes);
  leaf.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true }, { name: 'extKeyUsage', serverAuth: true }, { name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] }, { name: 'subjectKeyIdentifier' }, { name: 'authorityKeyIdentifier', keyIdentifier: forge.util.hexToBytes(ca.getExtension('subjectKeyIdentifier').subjectKeyIdentifier) }]);
  leaf.sign(keys.privateKey, forge.md.sha256.create());
  return { ca: forge.pki.certificateToPem(ca), cert: forge.pki.certificateToPem(leaf), key: forge.pki.privateKeyToPem(leafKeys.privateKey) };
}
function clientCsr(clientId) {
  const forge = require('node-forge');
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const csr = forge.pki.createCertificationRequest(); csr.publicKey = keys.publicKey;
  csr.setSubject([{ name: 'commonName', value: clientId }]); csr.sign(keys.privateKey, forge.md.sha256.create());
  return { csr: forge.pki.certificationRequestToPem(csr), key: forge.pki.privateKeyToPem(keys.privateKey) };
}
function request(port, ca, client, route, body) {
  return deadline(new Promise((resolve, reject) => {
    const bytes = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = https.request({ hostname: '127.0.0.1', port, path: route, method: bytes ? 'POST' : 'GET', ca, cert: client?.cert, key: client?.key, rejectUnauthorized: true, agent: false, headers: bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {} }, (res) => {
      const chunks = []; res.on('data', (b) => chunks.push(b)); res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }); } catch (e) { reject(e); } });
    });
    req.setTimeout(15000, () => req.destroy(new Error('fixture_https_timeout')));
    req.on('error', reject); if (bytes) req.write(bytes); req.end();
  }), 'https_request');
}
function safeError(error) {
  // Never retain payloads, URLs, certificate material, bootstrap tokens or JWTs.
  return { name: String(error?.name || 'Error'), code: typeof error?.code === 'string' ? error.code : undefined, status: error?.getStatus?.() || error?.status || error?.statusCode, message: String(error?.message || 'unknown').replace(/https?:\/\/\S+/g, '[url]').replace(/eyJ[A-Za-z0-9_.-]+/g, '[token]').slice(0, 240) };
}
module.exports = { fs, path, root, product, sourceFiles, hashes, deadline, freePort, tcpOwner, serverPki, clientCsr, request, safeError, randomUUID };

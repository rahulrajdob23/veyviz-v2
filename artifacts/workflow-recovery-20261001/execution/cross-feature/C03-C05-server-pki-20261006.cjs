'use strict';
// Isolated loopback server trust only; client certificates remain native owner-issued.
exports.server = function server() {
  const forge = require('node-forge'), pki = forge.pki;
  const caKeys = pki.rsa.generateKeyPair(2048), ca = pki.createCertificate();
  ca.publicKey = caKeys.publicKey; ca.serialNumber = '01';
  ca.validity.notBefore = new Date(Date.now() - 60000); ca.validity.notAfter = new Date(Date.now() + 3600000);
  ca.setSubject([{ name: 'commonName', value: 'owned-ai-transport-ca' }]); ca.setIssuer(ca.subject.attributes);
  ca.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true },
    { name: 'subjectKeyIdentifier' }, { name: 'authorityKeyIdentifier', keyIdentifier: true }]);
  ca.sign(caKeys.privateKey, forge.md.sha256.create());
  const keys = pki.rsa.generateKeyPair(2048), leaf = pki.createCertificate();
  leaf.publicKey = keys.publicKey; leaf.serialNumber = '02'; leaf.validity.notBefore = ca.validity.notBefore;
  leaf.validity.notAfter = ca.validity.notAfter;
  leaf.setSubject([{ name: 'commonName', value: 'c05-ai.example.test' }]); leaf.setIssuer(ca.subject.attributes);
  leaf.setExtensions([{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true }, { name: 'subjectAltName', altNames: [{ type: 2, value: 'c05-ai.example.test' }, { type: 7, ip: '127.0.0.1' }] },
    { name: 'subjectKeyIdentifier' }, { name: 'authorityKeyIdentifier', keyIdentifier: forge.util.hexToBytes(ca.getExtension('subjectKeyIdentifier').subjectKeyIdentifier) }]);
  leaf.sign(caKeys.privateKey, forge.md.sha256.create());
  return { ca: pki.certificateToPem(ca), cert: pki.certificateToPem(leaf), key: pki.privateKeyToPem(keys.privateKey) };
};

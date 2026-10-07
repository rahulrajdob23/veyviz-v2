'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), Module = require('node:module');
const root = path.resolve(__dirname, '../../../..'), prefix = path.join(__dirname, 'alerts-native-boundary-20261007-');
const pin = filename => ({ path: filename, sha256: crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex') });
const bindingPath = path.join(__dirname, 'alerts-indeterminate-candidate-20261007-request.json'), binding = JSON.parse(fs.readFileSync(bindingPath));
const extractedRoot = 'C:/secure/acceptance-alerts-d022-compiled-20261007-extract01';
const load = Module.createRequire(path.join(root, 'services/alerts/dist/notification.service.js'));
const dependencyPackages = Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'services/alerts/package.json'))).dependencies).filter(name => !name.startsWith('@veyviz/')).map(name => {
  let directory = path.dirname(load.resolve(name));
  while (true) { const filename = path.join(directory, 'package.json'); if (fs.existsSync(filename)) { const metadata = JSON.parse(fs.readFileSync(filename)); if (metadata.name === name) return { name, version: metadata.version, ...pin(filename) }; } const parent = path.dirname(directory); if (parent === directory) throw Error('dependency metadata not found'); directory = parent; }
});
const request = { kind: 'alerts-native-real-boundary-prepared-request', rootReviewed: false, minimumHostMiB: 1536, imageRef: binding.imageRef,
  mongoUri: 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',
  protectedOriginalDatabases: ['workflow_mr07_replay_5e651e30919c439b985fcbbfa6d2c1a3', 'workflow_two_rules_93881bae2b49438aa68c4f61cfd8be5b', 'workflow_w06_26ad8a1446c443b1aafeb17999870e63'],
  outputPath: prefix + 'actual01.json', extractedRoot, extraction: pin(path.join(extractedRoot, 'extraction-receipt.json')), inventory: pin(path.join(extractedRoot, 'compiled-image-inventory.json')),
  binding: pin(bindingPath), qualification: pin(path.join(__dirname, 'alerts-indeterminate-candidate-20261007-qualification.json')), dependencyPackages,
  pins: [pin(prefix + 'runner01.cjs'), pin(path.join(root, 'services/alerts/src/services/delivery-outbox.mongo.spec.ts'))],
  authorization: { authority: 'root must review and produce a new ROOT request before execution', scope: 'six synthetic real Mongo + loopback HTTP/SMTP component cases only; random owned DBs dropped; all original stores read only', externalSends: 0, deployments: 0, dbStartup: false, wholeImageRuntimeClaim: false } };
const filename = prefix + 'request01.json'; fs.writeFileSync(filename, JSON.stringify(request, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ prepared: true, request: pin(filename), runner: pin(prefix + 'runner01.cjs'), rootReviewRequired: true, executions: 0 }));

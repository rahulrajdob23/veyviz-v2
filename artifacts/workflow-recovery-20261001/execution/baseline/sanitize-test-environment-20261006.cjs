'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { protect } = require('../lpr-watchlist/W06-recover-human-auth.cjs');
const base = path.resolve(__dirname, '../analytics');
const names = ['analytics-panel-focus-regression-20261006.json',
  'analytics-panel-focus-regression-corrected-20261006.json',
  'analytics-panel-focus-regression-native-label-20261006.json'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const receipts = [];
for (const name of names) {
  const file = path.join(base, name), raw = fs.readFileSync(file);
  assert(raw.length < 96 * 1024, 'Bounded original capture');
  const text = raw.toString(), suffix = text.indexOf('\nundefined');
  const report = JSON.parse(suffix < 0 ? text : text.slice(0, suffix));
  assert(report.config.webServer.env && typeof report.config.webServer.env === 'object');
  const encrypted = protect(raw), privatePath = path.join('C:/secure', 'veyviz-private-' + name + '.dpapi');
  fs.writeFileSync(privatePath, encrypted, { flag: 'wx', mode: 0o600 });
  const restored = protect(fs.readFileSync(privatePath), true);
  assert.equal(sha(restored), sha(raw), 'Private original roundtrip');
  restored.fill(0);
  const removedNames = Object.keys(report.config.webServer.env);
  delete report.config.webServer.env;
  report.privateEnvironmentOmitted = true;
  const sanitized = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(file, sanitized);
  receipts.push({ path: path.relative(process.cwd(), file), originalSHA256: sha(raw),
    sanitizedSHA256: sha(sanitized), currentUserDPAPI: true,
    privateOriginalOutsideRepository: true, removedEnvironmentKeyCount: removedNames.length,
    testResultsChanged: false, trailingFailedProcessOutputOmitted: suffix >= 0 });
  raw.fill(0);
}
const receipt = { kind: 'test-capture-environment-redaction', acceptanceProof: false,
  credentialValuesEmitted: false, originalCapturesPrivatelyPreserved: true, captures: receipts };
fs.writeFileSync(path.join(__dirname, 'test-capture-environment-redaction-20261006.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));

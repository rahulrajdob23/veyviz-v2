'use strict';
// Filesystem qualification only; no owner imports, credential decryption or acceptance award.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..'), mock = path.join(__dirname, 'applying-mock');
const admission = JSON.parse(fs.readFileSync(path.join(mock, 'native-consumer-2026-10-03T16-58-46.535Z-a69ed1d9-e765-4d4c-a9ed-09187636f9ed.json')));
const main = JSON.parse(fs.readFileSync(path.join(mock, 'native-consumer-native-taxonomy-2026-10-03T17-19-57.062Z-cf3f25d4-88ae-470b-acf7-ab09f4bbf925.json')));
assert.equal(main.status, 'pass');
assert.equal(main.database, admission.database);
assert.equal(main.identityDatabase, admission.identityDatabase);
assert.equal(main.issued.fingerprint, admission.issued.fingerprint);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const files = [admission, main].map(receipt => {
  const directory = path.resolve(root, receipt.stateDirectory);
  assert(directory.startsWith(mock + path.sep), 'state_directory_outside_mock');
  return Object.fromEntries(['active-config.json', 'issued-identity.dpapi'].map(name => {
    const bytes = fs.readFileSync(path.join(directory, name));
    if (name.endsWith('.dpapi')) assert(!bytes.includes(Buffer.from('PRIVATE KEY')), 'plaintext_key_marker');
    return [name, sha(bytes)];
  }));
});
const worker = fs.readFileSync(path.join(mock, 'applying-worker.cjs'), 'utf8');
assert(worker.includes('req.setTimeout(7000'), 'worker_timeout_source_changed');
assert(worker.includes('if(e.statusCode!==410)throw e'), 'worker_410_source_changed');
console.log(JSON.stringify({status:'pass', basis:'filesystem qualification only', acceptance:false,
  database:main.database, identityDatabase:main.identityDatabase, clientId:main.issued.clientId,
  receiptStateHashes:files, workerSha:sha(worker),
  limits:['No DPAPI decryption or certificate validity inspection','No live registration/state/guard proof','No runtime retry/backoff or leakage proof']}));

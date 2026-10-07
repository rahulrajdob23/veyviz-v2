const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = name => fs.readFileSync(path.join(__dirname, name));
const predecessor = JSON.parse(read('manifest.json'));
for (const file of predecessor.files) {
  const retained = file.file === 'PROGRESS.md' ? 'PROGRESS-initial.md' : file.file;
  assert.equal(hash(read(retained)), file.sha256, 'predecessor changed: ' + file.file);
}
const check = JSON.parse(cp.execFileSync(process.execPath, [path.join(__dirname, 'verify-continuation.cjs')], {encoding:'utf8'}));
assert.equal(check.ok, true);
const repo = path.resolve(__dirname, '../../../..');
const clip = fs.readFileSync(path.join(repo, 'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'));
assert.equal(clip.length, 4392489);
assert.equal(hash(clip), 'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f');
const credentialLines = fs.readFileSync('C:/secure/staging-creds.txt', 'utf8').split(/\r?\n/);
const secrets = credentialLines.filter(line => /^(?:username|password)\s*[:=]/i.test(line.trim()))
  .map(line => line.slice(line.search(/[:=]/)+1).trim()).filter(value => value.length > 3);
assert(secrets.length >= 2 && secrets.length % 2 === 0, 'credential format not recognized; refusing unverified scan');
const files = fs.readdirSync(__dirname).filter(name => !['manifest-continuation01.json', 'verification-continuation01.json'].includes(name)).sort();
let findings = 0;
const entries = files.map(file => {
  const bytes = read(file);
  if (/\.(?:jsonl?|md|txt|cjs)$/.test(file)) {
    const content = bytes.toString('utf8');
    findings += secrets.filter(secret => content.includes(secret) || content.includes(encodeURIComponent(secret))).length;
  }
  return {file, bytes:bytes.length, sha256:hash(bytes)};
});
assert.equal(findings, 0, 'credential values detected; refusing seal');
const receipt = {at:new Date().toISOString(), ...check, localClipBytes:clip.length, localClipSHA256:hash(clip), predecessorFilesVerified:predecessor.files.length, credentialFindings:findings};
fs.writeFileSync(path.join(__dirname, 'verification-continuation01.json'), JSON.stringify(receipt,null,2)+'\n', {flag:'wx'});
entries.push({file:'verification-continuation01.json', bytes:read('verification-continuation01.json').length, sha256:hash(read('verification-continuation01.json'))});
fs.writeFileSync(path.join(__dirname, 'manifest-continuation01.json'), JSON.stringify({at:receipt.at, predecessorSHA256:hash(read('manifest.json')), predecessorProgressRetainedAs:'PROGRESS-initial.md', files:entries},null,2)+'\n', {flag:'wx'});
console.log(JSON.stringify({ok:true, files:entries.length, predecessorFilesVerified:predecessor.files.length, credentialFindings:findings, fixtureWrites:0, familyAcceptance:false}));

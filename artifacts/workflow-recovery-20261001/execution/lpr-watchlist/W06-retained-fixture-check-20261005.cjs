'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../../../../');
const receiptPath = path.join(__dirname, 'W06-retained-fixture-20261005.json');
const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
const oldPath = path.join(__dirname, 'W06-continuation-2026-10-04T13-11-39.965Z.json');
const currentPath = path.join(__dirname, 'W06-continuation-2026-10-05T02-54-45.623Z.json');
const old = JSON.parse(fs.readFileSync(oldPath, 'utf8'));
const current = JSON.parse(fs.readFileSync(currentPath, 'utf8'));
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

for (const [name, source] of Object.entries(receipt.provenance.sourceHashes)) {
  const file = path.resolve(root, source.path);
  assert.equal(sha256(file), source.sha256, `raw source hash changed: ${name}`);
}

for (const field of ['recreationBindingsVerified', 'subjectReplacements', 'recreationBindingResponses']) {
  assert.deepStrictEqual(receipt[field], old[field], `retained guard changed: ${field}`);
  assert.equal(JSON.stringify(receipt[field]), JSON.stringify(old[field]), `guard serialization changed: ${field}`);
}
assert.equal(receipt.recreatedContainerInspect.id, old.recreatedContainerInspect.id,
  'retained container identity changed');
assert.deepStrictEqual(receipt.fixture, current.fixture, 'current retained fixture changed');
assert.equal(JSON.stringify(receipt.fixture), JSON.stringify(current.fixture), 'fixture serialization changed');
assert.equal(receipt.taxonomyOriginCountGap.previouslyReportedOriginCount, 22);
assert.equal(receipt.taxonomyOriginCountGap.currentFixtureReceiptObservedCount,
  current.nativeTaxonomyInitialization.response.data.length);
assert.equal(receipt.taxonomyOriginCountGap.currentFixtureReceiptObservedCount, 21);
assert.equal(receipt.taxonomyOriginCountGap.status, 'preserved_unresolved_not_claimed_unchanged');

const wrapperPath = path.join(__dirname, 'W06-resume-wrapper.cjs');
const mainPath = path.join(__dirname, 'W06-continuation-main.cjs');
const wrapper = fs.readFileSync(wrapperPath, 'utf8');
const main = fs.readFileSync(mainPath, 'utf8');
assert.match(wrapper, /const held=JSON\.parse\(fs\.readFileSync\(retainedReceipt,'utf8'\)\)/);
assert.match(wrapper, /if\(!held\.fixture\)await assertBusinessAbsent/);
assert.match(wrapper, /main\(\{freeze,mode:'boundary',retainedFixture:held\.fixture/);
assert.match(main, /existingFixture:retainedFixture/);
assert.match(main, /let fixture=retainedFixture;if\(!fixture\)fixture=await require\('\.\/W06-chain-fixture\.cjs'\)\.create/);

console.log(JSON.stringify({
  pass: true,
  receipt: path.basename(receiptPath),
  guardFieldsUnchanged: 4,
  fixtureFieldsExact: Object.keys(current.fixture).length,
  attributedRawSourceHashesMatched: Object.keys(receipt.provenance.sourceHashes).length,
  taxonomyOriginCountGap: '22 versus 21 retained as unresolved',
  existingFixturePassThroughAndCreateSkip: true,
  runtimeOrFixtureCreationExecuted: false,
}));

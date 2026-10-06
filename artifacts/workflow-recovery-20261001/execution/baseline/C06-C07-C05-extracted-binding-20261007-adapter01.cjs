'use strict';
// Explicit component binding only. No automatic preload or release/runtime admission.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto'), Module = require('node:module');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function checked(ref) { assert.match(ref.sha256, /^[a-f0-9]{64}$/); const bytes = fs.readFileSync(ref.path); assert.equal(sha(bytes), ref.sha256, 'external binding custody:' + ref.path); return JSON.parse(bytes); }
function regular(file) { assert(fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink(), 'regular external compiled file required'); return fs.readFileSync(file); }
function admit(requestPath, requestSHA256) {
  const request = checked({ path: requestPath, sha256: requestSHA256 });
  assert.equal(request.kind, 'C06-C07-C05-extracted-component-binding-request01');
  assert.equal(sha(fs.readFileSync(__filename)), request.adapter.sha256);
  assert.equal(path.resolve(request.adapter.path), __filename);
  assert.equal(request.primaryRoot, 'E:/vw/veyviz-mobile-app-v2');
  assert.equal(request.extractionRoot, 'C:/secure/acceptance-gateway-e675-compiled-20261007-extract03');
  const receipt = checked(request.extractionReceipt), inventory = checked(request.imageInventory), delta = checked(request.imageDelta), before = checked(request.beforeInventory), proof = checked(request.securityProof);
  checked(request.originalDescriptor); checked(request.sixSourceReview);
  assert(receipt.completed && receipt.containerStarts === 0 && receipt.imagePulls === 0 && receipt.localDistWrites === 0 && receipt.overlayRebound === false);
  assert(receipt.cleanup.some(row => row.removedWithoutForce === true && row.neverStarted === true && row.sameExactOwnedId === receipt.containerId));
  assert.equal(receipt.imageRef, request.imageRef); assert.equal(inventory.imageRef, request.imageRef); assert.equal(proof.imageRef, request.imageRef);
  assert.equal(proof.originBuildId, '56524590-0edf-4b1c-882c-6e5bb19df1e1'); assert.equal(proof.jobId, '066725f6-532a-4241-a4b6-96249f99e857');
  assert.equal(proof.sourceCommit, 'c0724751e5d71525a975236b94ef3068bd161ffc'); assert.equal(proof.releaseConfigDigest, 'sha256:75b740ec6e93b94f499a929eaf6cb649d2ba5cf12bfa5bd8e4b1e2167339ecf6');
  assert(proof.valid && Date.parse(proof.security.expiresAt) > Date.now(), 'fresh authenticated component security proof required');
  assert.equal(inventory.files.length, 375); assert.equal(delta.delta.length, 92);
  assert.deepEqual(delta.delta.filter(row => row.kind === 'changed').map(row => row.path).sort(), ['gateway/dto/lpr.dto.js', 'gateway/i18n/ar/common.json', 'gateway/i18n/en/common.json', 'gateway/tsconfig.build.tsbuildinfo']);
  const removed = delta.delta.filter(row => row.kind === 'removed'); assert.equal(removed.length, 88); assert.equal(removed.filter(row => row.path.endsWith('.d.ts')).length, 87);
  assert.deepEqual(removed.filter(row => !row.path.endsWith('.d.ts')).map(row => row.path), ['shared/config/secret-env.spec.js']);
  assert(delta.delta.every(row => row.kind === 'changed' || row.kind === 'removed'));
  const extracted = new Map();
  for (const row of inventory.files) {
    assert(['gateway', 'contracts', 'shared', 'internal-rpc'].includes(row.key));
    assert(row.path && !path.isAbsolute(row.path) && !row.path.split('/').some(part => part === '..' || part === '' || part.includes('\\')));
    const key = row.key + '/' + row.path; assert(!extracted.has(key));
    const file = path.join(request.extractionRoot, row.key, row.path); assert.equal(sha(regular(file)), row.sha256, 'actual image inventory:' + key); extracted.set(key, row.sha256);
  }
  for (const row of before.files) assert.equal(sha(regular(path.join(request.primaryRoot, request.mappings.find(m => m.key === row.key).primaryPrefix, row.path))), row.sha256, 'restored physical bytes changed');
  assert.equal(request.consumedCompiledPins.length, 272);
  for (const row of request.consumedCompiledPins) { assert.equal(extracted.get(row.imageKey), row.imageSHA256); assert.equal(sha(regular(path.join(request.primaryRoot, row.file))), row.physicalSHA256); assert(row.physicalSHA256 === row.imageSHA256 || row.file === 'services/api-gateway/dist/dto/lpr.dto.js', 'unreviewed consumed executable delta'); }
  const dto = request.consumedCompiledPins.find(row => row.file === 'services/api-gateway/dist/dto/lpr.dto.js');
  assert.equal(dto.imageSHA256, '0084bf9f4ddf56c7589735afabc7e0caad00806d39ea22bcb3a77a3d762a9995');
  assert.equal(dto.physicalSHA256, '37880cf5aeff4eb88b4fa6eb4c2ca95bf7825a7d6fd81cc87d929481aa265f3c');
  assert.equal(sha(regular(request.nativeSource.path)), request.nativeSource.sha256);
  return { request, dto, physicalFilename: path.resolve(request.primaryRoot, dto.file), imageFilename: path.resolve(request.extractionRoot, dto.imageKey), requestSHA256 };
}
function bindGatewayDTO(requestPath, requestSHA256) {
  const admitted = admit(requestPath, requestSHA256), { physicalFilename, imageFilename, dto } = admitted;
  assert(!require.cache[physicalFilename], 'external DTO must bind before any Gateway import');
  const compiled = new Module(physicalFilename, module); compiled.filename = physicalFilename; compiled.paths = Module._nodeModulePaths(path.dirname(physicalFilename));
  require.cache[physicalFilename] = compiled;
  try { compiled._compile(regular(imageFilename).toString('utf8'), physicalFilename); compiled.loaded = true; } catch (error) { delete require.cache[physicalFilename]; throw error; }
  return { exports: compiled.exports, binding: { physicalFilename, imageFilename, physicalSHA256: dto.physicalSHA256, executedSHA256: dto.imageSHA256, nativeSource: admitted.request.nativeSource, nativeSourceCommit: 'c0724751e5d71525a975236b94ef3068bd161ffc', requestSHA256, dependencyResolutionUsesOriginalDirname: true, primaryWrites: 0, componentOnly: true, runtimeAdmitted: false } };
}
module.exports = { admit, bindGatewayDTO };

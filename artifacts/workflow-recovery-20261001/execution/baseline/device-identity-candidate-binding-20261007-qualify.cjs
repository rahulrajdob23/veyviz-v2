'use strict';
// Source-only custody check: no aliases, compiled imports, owners, or distribution writes.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const primaryRoot = 'E:/vw/veyviz-mobile-app-v2';
const extractionRoot = 'C:/secure/acceptance-device-identity-6e242-compiled-20261007-extract01';
const prefix = path.join(primaryRoot, 'artifacts/workflow-recovery-20261001/execution/baseline/device-identity-candidate-binding-20261007-');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const flatten = value => Array.isArray(value) ? value.flatMap(flatten) : [value];
function bytes(file) {
  const stat = fs.lstatSync(file); assert(stat.isFile() && !stat.isSymbolicLink(), 'regular custody file required');
  return fs.readFileSync(file);
}
const pin = file => ({ path: file, sha256: hash(bytes(file)) });
function read(file) { return JSON.parse(bytes(file)); }
function walk(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(root, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}
function qualify() {
  assert.deepEqual(flatten([[1], [[2]], 3]), [1, 2, 3]);
  const receiptFile = path.join(extractionRoot, 'extraction-receipt.json');
  assert.equal(pin(receiptFile).sha256, '2c3cff9c55fcc87d21bfeaa00c0e58e1a646c80ce50789f41382a8bae7eeb81c');
  const receipt = read(receiptFile);
  assert(receipt.completed && receipt.containerStarts === 0 && receipt.runtimeExecuted === false && receipt.aliasBound === false);
  assert.equal(receipt.imageId, 'sha256:6e242bedcbeb71b6bb16aec3c9de691eefc8f54408a36581503fbbce52116383');
  assert(receipt.cleanup.some(row => row.ownedId === receipt.containerId && row.neverStarted && row.removedWithoutForce));
  assert.equal(receipt.isolation.networkMode, 'none'); assert.equal(receipt.isolation.state.Pid, 0);
  assert(receipt.isolation.readonlyRootfs && receipt.isolation.mounts.length === 0 && !receipt.isolation.state.Running);
  assert.equal(Object.keys(receipt.isolation.portBindings).length, 0);
  assert.equal(receipt.sharedProbes.length, 2);
  assert(receipt.sharedProbes.every(row => row.present === false && row.exitCode === 1 && row.nativeError.includes('Could not find the file') && row.nativeError.includes(receipt.containerId)));
  const requestFile = path.join(primaryRoot, 'artifacts/workflow-recovery-20261001/execution/baseline/device-identity-candidate-20261007-request.json');
  assert.equal(pin(requestFile).sha256, receipt.requestSha256);
  const request = read(requestFile);
  for (const ref of [request.beforeInventory, request.nativeOrigin, request.nativeSigning, request.nativeSecurity, request.nativeSbom, ...request.sourcePins]) assert.equal(pin(ref.path).sha256, ref.sha256, 'frozen source/custody pin');
  const inventoryFile = path.join(extractionRoot, 'compiled-image-inventory.json'), deltaFile = path.join(extractionRoot, 'physical-primary-versus-candidate-delta.json');
  const inventory = read(inventoryFile), delta = read(deltaFile), before = read(request.beforeInventory.path);
  assert.equal(inventory.imageRef, receipt.imageRef);
  const candidateInventory = flatten(inventory.physicalCandidateFiles);
  const seen = new Set();
  for (const row of candidateInventory) {
    assert(['device', 'contracts'].includes(row.key));
    assert(!path.isAbsolute(row.path) && !row.path.split(/[\\/]/).some(part => part === '..' || part === ''));
    const key = row.key + '/' + row.path; assert(!seen.has(key)); seen.add(key);
    assert.equal(pin(path.join(extractionRoot, row.key, row.path)).sha256, row.sha256, 'actual candidate bytes');
  }
  for (const row of flatten(before.files)) {
    const root = request.comparisonRoots.find(item => item.key === row.key); assert(root);
    assert.equal(pin(path.join(root.path, row.path)).sha256, row.sha256, 'primary physical bytes unchanged');
  }
  const groups = [], consumedCompiledPins = [];
  for (const key of ['device', 'contracts']) {
    const physicalRoot = request.comparisonRoots.find(row => row.key === key).path;
    const candidateRoot = path.join(extractionRoot, key);
    const map = root => new Map(walk(root).filter(file => file.endsWith('.js')).map(file => [path.relative(root, file).replaceAll('\\', '/'), file]));
    const physical = map(physicalRoot), candidate = map(candidateRoot);
    assert.deepEqual([...physical.keys()].sort(), [...candidate.keys()].sort(), 'complete native JS set');
    const differences = []; let rawExact = 0;
    for (const [relative, imageFile] of candidate) {
      const physicalFile = physical.get(relative), a = bytes(physicalFile), b = bytes(imageFile);
      const row = { imageKey: key + '/' + relative, physical: pin(physicalFile), candidate: pin(imageFile), rawExact: a.equals(b) };
      consumedCompiledPins.push(row);
      if (row.rawExact) rawExact++; else {
        const lineEndingsOnly = a.toString('utf8').replaceAll('\r\n', '\n') === b.toString('utf8').replaceAll('\r\n', '\n');
        assert(lineEndingsOnly, 'unqualified native JS difference'); differences.push({ ...row, lineEndingsOnly });
      }
    }
    groups.push({ key, primaryJavaScript: physical.size, candidateJavaScript: candidate.size, rawExact, differences, added: 0, removed: 0 });
  }
  assert.equal(groups[0].candidateJavaScript, 33); assert.equal(groups[1].candidateJavaScript, 30);
  assert.deepEqual(groups[0].differences.map(row => row.imageKey).sort(), ['device/migration/migrate-topology-identities.js', 'device/persistence/integration-subscription.store.js']);
  assert.equal(groups[1].differences.length, 0);
  const packages = request.packagePins.filter(row => row.key !== 'shared').map(row => {
    const imageFile = path.join(extractionRoot, row.key + '-package.json'), a = bytes(row.path), b = bytes(imageFile);
    assert.equal(a.toString().replaceAll('\r\n', '\n'), b.toString().replaceAll('\r\n', '\n'), 'package line endings only');
    return { key: row.key, physical: pin(row.path), candidate: pin(imageFile), rawExact: a.equals(b), lineEndingsOnly: !a.equals(b), parsedJsonExact: true };
  });
  const aiClasses = request.classPhysicalPins.map(row => {
    const imageFile = path.join(extractionRoot, 'device', row.classpath); assert.equal(pin(imageFile).sha256, row.sha256);
    return { classpath: row.classpath, physical: pin(row.path), candidate: pin(imageFile), rawExact: true };
  });
  const rawDelta = flatten(delta.runtimeJavaScriptDelta), sharedAbsentJavaScript = rawDelta.filter(row => row.path.startsWith('shared/'));
  assert(sharedAbsentJavaScript.every(row => row.kind === 'removed'));
  assert.deepEqual(rawDelta.filter(row => !row.path.startsWith('shared/')).map(row => row.path).sort(), groups[0].differences.map(row => row.imageKey).sort());
  return { kind: 'device-identity-candidate-source-byte-qualification', imageRef: receipt.imageRef,
    helper: pin(__filename), extractionReceipt: pin(receiptFile), extractionRequest: pin(requestFile), imageInventory: pin(inventoryFile), imageDelta: pin(deltaFile), beforeInventory: request.beforeInventory,
    candidatePhysicalFiles: candidateInventory.length, groups, packages, aiClasses, consumedCompiledPins,
    existingRuntimeDelta: { flattenedRows: rawDelta.length, nativeDeviceContractsChanged: 2, sharedAbsentJavaScript: sharedAbsentJavaScript.length },
    shared: { absentFromCandidate: true, nativeCopyErrorsQualified: true, declaredDeviceDependency: false, noCandidateBytesInvented: true },
    selectedCandidateBytesReady: true, allPrimaryRawJavaScriptExact: false, aliasBindingRequiredForChangedBytes: groups[0].differences.map(row => row.imageKey),
    actualExecutedHashes: [], thirdPartyBytesQualified: false, runtimeExecuted: false, aliasBound: false, familyAccepted: false,
    effects: { primaryDistWrites: 0, primarySourceWrites: 0, compiledImports: 0, aliases: 0, owners: 0, compilerBuilds: 0, DockerCalls: 0, paidBuilds: 0 },
    remaining: 'Root must admit exact selected candidate bytes and actual candidate-executed PostgreSQL/Topology snapshot proof; this report alone is not runtime or whole-image proof.' };
}
if (require.main === module) {
  const report = qualify();
  if (process.argv.includes('--receipt')) {
    fs.writeFileSync(prefix + 'qualification.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  }
  console.log(JSON.stringify({ candidatePhysicalFiles: report.candidatePhysicalFiles, nativeJavaScript: report.consumedCompiledPins.length,
    groups: report.groups.map(({ key, rawExact, candidateJavaScript, differences }) => ({ key, rawExact, candidateJavaScript, differences: differences.length })),
    aiClassesRawExact: report.aiClasses.length, packageLineEndingDifferences: report.packages.filter(row => row.lineEndingsOnly).length, existingRuntimeDelta: report.existingRuntimeDelta,
    aliasBound: false, runtimeExecuted: false, primaryDistWrites: 0 }));
}
module.exports = { qualify };

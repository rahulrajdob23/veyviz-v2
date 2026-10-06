'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto'), vm = require('node:vm');
const root = path.resolve(__dirname, '../../../..'), relative = value => path.relative(root, value).replaceAll('\\', '/'), sha = value => crypto.createHash('sha256').update(value).digest('hex');
const graphFile = path.join(__dirname, 'C03-C05-native-graph-20261006.cjs'), beforeFile = path.join(__dirname, 'C03-C05-signaling-native-resolution-preimage-20261006.cjs');
const readyFile = path.join(__dirname, '../permissions/P02-native-launch-ready13-20261006.json'), graph = fs.readFileSync(graphFile, 'utf8'), before = fs.readFileSync(beforeFile, 'utf8'), ready = JSON.parse(fs.readFileSync(readyFile));
const gate = "  const installedSignaling = require('../applying-human/Applying-human-D21-signaling-installed.cjs'); receipt.signalingDependenciesBeforeOwners = installedSignaling.dependencies();\n";
const old = "  await require('../applying-human/Applying-human-D21-signaling.cjs').prepare({ redisUrl, cleanup, receipt });";
assert.equal(graph, before.replace(old, '  await installedSignaling.prepare({ redisUrl, cleanup, receipt });').replace("  const fixture = require('../applying-human/Applying-human-D21-fixture.cjs').plan()", gate + "  const fixture = require('../applying-human/Applying-human-D21-fixture.cjs').plan()"));
for (const map of [ready.pins, ready.sourcePins, ready.freeze?.pins, ready.freeze?.sourcePins]) assert(!map?.[relative(graphFile)], 'active P02 source pin overlap');
new vm.Script(graph, { filename: graphFile });
assert(graph.indexOf(gate) < graph.indexOf('mongoose.createConnection('));
assert(graph.indexOf(gate) < graph.indexOf("docker(['run'"));
assert(graph.indexOf(gate) < graph.indexOf(".plan(), entry ="));
const net = require('node:net'), cp = require('node:child_process'), originals = [], attempts = [];
function block(object, key) { const prior = object[key]; originals.push(() => { object[key] = prior; }); object[key] = () => { attempts.push(key); throw Error('source control forbids runtime effect: ' + key); }; }
block(net.Server.prototype, 'listen'); block(net.Socket.prototype, 'connect');
for (const method of ['spawn', 'fork', 'exec', 'execFile', 'execSync', 'execFileSync']) block(cp, method);
const receipt = { kind: 'C03-C05-signaling-native-resolution-effectfree-control', completed: false, familyAccepted: false, graph: { path: relative(graphFile), beforeSHA: sha(before), afterSHA: sha(graph), unchangedRemainderExact: true }, activeP02: { path: relative(readyFile), sha256: sha(fs.readFileSync(readyFile)), pinCount: Object.keys(ready.pins).length, changedFileOverlap: false }, preparationOnly: true, authenticationFlows: 0, ownerWrites: 0 };
try {
  assert.equal(typeof require(graphFile).prepare, 'function');
  assert(process.memoryUsage().rss / 1048576 <= 96, 'dependencies import admission RSS <=96MiB');
  const installed = require('../applying-human/Applying-human-D21-signaling-installed.cjs');
  const proof = installed.dependencies();
  assert(proof.deferredPrepareTargetsResolvedAndLoaded && proof.actualExpressCompositionWithoutListener);
  assert.equal(proof.listeners, 0); assert.equal(proof.redisConnections, 0); assert.equal(proof.ownerWrites, 0); assert.deepEqual(attempts, []);
  const currentRssMiB = process.memoryUsage().rss / 1048576, peakRssMiB = process.resourceUsage().maxRSS / 1024;
  receipt.memory = { currentRssMiB, peakRssMiB, permittedMiB: 128 };
  assert(currentRssMiB <= 128 && peakRssMiB <= 128, 'effectfree source/import control <=128MiB RSS');
  receipt.nativeDependencies = { nativeResolutionOwner: relative(proof.nativeResolutionOwner), targets: proof.targets.map(value => ({ request: value.request, sha256: value.sha256, loaded: value.loaded })), listeners: 0, redisConnections: 0, ownerWrites: 0 };
  receipt.completed = true;
} catch (error) { receipt.error = { name: error.name, message: error.message }; process.exitCode = 1; }
finally {
  for (const restore of originals.reverse()) restore();
  receipt.forbiddenRuntimeAttempts = attempts;
  const file = path.join(__dirname, 'C03-C05-signaling-native-resolution-control-actual-20261006.json');
  fs.writeFileSync(file, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ artifact: relative(file), sha256: sha(fs.readFileSync(file)), completed: receipt.completed, memory: receipt.memory, error: receipt.error, owners: 0, authFlows: 0, familyAccepted: false }));
}

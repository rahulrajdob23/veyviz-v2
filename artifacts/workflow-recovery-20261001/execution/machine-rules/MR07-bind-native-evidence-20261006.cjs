'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { BSON } = require('mongodb');
const mainName = 'MR07-owned-native-main-2026-10-05T21-49-47.957Z-e4f9f28d-34ef-4ec0-9744-80d74d54cc58.json';
const tailName = 'MR07-retained-readback-1791237425809.json';
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, name)));
const sha = name => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, name))).digest('hex');
const main = read(mainName), tail = read(tailName), cold = read(tail.independentCold.receipt);
assert.equal(main.completed, false); assert(main.crash.ackHeld && main.crash.signal === 'SIGKILL' && main.crash.sendingAfterCrash);
assert(main.reclaimStartedAt > main.crash.nativeSendingLeaseExpiresAt);
assert.equal(tail.parentSHA256, sha(mainName)); assert(tail.completed && cold.completed && tail.resourcesClosed && cold.resourcesClosed);
assert.equal(tail.independentCold.code, 0); assert.equal(tail.ownedBeforeSHA, main.cloneAtExitSHA); assert.equal(tail.ownedAfterSHA, tail.ownedBeforeSHA);
assert.equal(tail.originalBeforeSHA, main.originalBeforeSHA); assert.equal(tail.originalAfterSHA, tail.originalBeforeSHA);
assert.equal(main.originalIdentityAfterSHA, main.originalIdentityBeforeSHA); assert(main.newIdentityDatabaseDropped && main.resourcesClosed);
const graph = BSON.EJSON.parse(fs.readFileSync(path.join(__dirname, main.cloneAtExitRaw), 'utf8'));
const intent = graph.analytics_business_outbox.find(row => String(row._id) === main.intent.id);
assert.equal(intent.status, 'delivered'); assert.equal(Number(intent.attempts), 2); assert.equal(intent.payloadHash, main.intent.payloadHash);
assert.equal(intent.ownerReceipt.status, 'duplicate'); assert.equal(intent.ownerReceipt.sourceEventId, main.machineFrame.eventId);
assert.equal(intent.ownerReceipt.incidentId, main.crash.incidentId);
assert.equal(graph.alerts.length, 1); assert.equal(graph.alert_incidents.length, 1); assert.equal(graph.alerts_incident_journal.length, 1);
assert.equal(graph.alerts_workflow_outbox.length, 1); assert.equal(graph.notification_delivery_jobs.length, 1); assert.equal(graph.notification_delivery_attempts.length, 1);
assert.equal(graph.alerts[0].id, main.crash.detectionId); assert.equal(graph.alert_incidents[0].id, main.crash.incidentId);
assert.equal(graph.notification_delivery_jobs[0].dryRun, true); assert.equal(graph.notification_delivery_jobs[0].deliveryState, 'test_mode');
const files = [mainName, main.cloneAtExitRaw, tailName, tail.independentCold.receipt, 'MR07-human-identity-20261006.cjs'];
const result = {
  kind: 'MR07-native-crash-replay-partial-evidence', nativeSequenceVerified: true, familyAccepted: false, humanUiHeld: true,
  lineage: { main: { receipt: mainName, completed: false, observedExit: 1, stage: main.stage, assertionTailReplacedByIndependentRead: true },
    readback: tailName, independentCold: tail.independentCold.receipt, originalReceiptsUnmodified: true, syntheticCombinedExecution: false },
  hashes: Object.fromEntries(files.map(name => [name, sha(name)])),
  selected: tail.independentCold.sameIds,
  crash: main.crash, reclaimStartedAt: main.reclaimStartedAt,
  replay: { outboxId: main.intent.id, attempts: Number(intent.attempts), status: intent.status, ownerReceipt: intent.ownerReceipt,
    detectionCount: 1, incidentCount: 1, incidentJournalRows: 1, workflowRows: 1, notificationJobs: 1, notificationAttempts: 1,
    notificationEffect: 'native AiSensy simulated test_mode; zero external sends' },
  cleanup: { originalMongoSHA256: tail.originalAfterSHA, ownedMongoSHA256: tail.ownedAfterSHA,
    originalPostgresSHA256: main.originalIdentityAfterSHA, postgresCloneDropped: true, resourcesClosed: true, ownedMongoRetained: true,
    machineCredentialExact: main.restoration.credentialExact, nativeAuthorityRestored: main.restoration },
  resources: { admittedFreeMiB: tail.hostFreeMiB, nativeApiOwnerMiB: tail.nativeApiOwnerRssMiB, independentColdMiB: cold.rssMiB },
  excludedSecondPrefix: { receipt: 'MR07-owned-native-main-2026-10-05T21-53-30.948Z-f8b1d4df-219a-4cc2-a739-171b8d77a806.json', usedForQualification: false },
  next: 'Genuine applying-01e1801c human OIDC callback, same IDs through real Web/Gateway/Alerts/delivery owners; human lease pending',
};
const file = path.join(__dirname, 'MR07-native-main-cold-partial-20261006.json');
fs.writeFileSync(file, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ artifact: file, nativeSequenceVerified: true, familyAccepted: false }));

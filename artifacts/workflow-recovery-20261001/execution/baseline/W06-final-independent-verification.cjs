'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const base = 'artifacts/workflow-recovery-20261001/execution/lpr-watchlist/';
const paths = {
  main: base + 'W06-continuation-2026-10-05T08-55-33.262Z.json',
  cold: base + 'W06-cold-2026-10-05T08-55-31.208Z.json',
  freeze: base + 'W06-resume-current-freeze-hierarchy-main-cold-20261005.json',
  packet: base + 'W06-hierarchy-main-cold-launch-packet-20261005.json',
  monitor: base + 'W06-business-main-cold-hierarchy-approved-20261005.monitor.json',
};
const expectedFreezeSha = 'ae38175d6dd6393ae0e2ed24d663e0561a578387c03d20897dd01598e51569dd';
const checks = {};
const inputs = {};
function fail(name, condition, details) {
  checks[name] = Boolean(condition);
  if (!condition) throw new Error(name + (details ? ': ' + details : ''));
}
function bytes(relative) { return fs.readFileSync(path.resolve(root, relative)); }
function sha(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function json(relative) {
  const data = bytes(relative);
  inputs[relative] = sha(data);
  return JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''));
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function capturePin(relative, expected) {
  const actual = sha(bytes(relative));
  if (actual !== expected) throw new Error('pin mismatch: ' + relative);
  return actual;
}
function authMap(rows) { return Object.fromEntries(rows.map(row => [row.human, row])); }
function checkAuth(main, cold, packet) {
  const mainAuth = authMap(main.auth), coldAuth = authMap(cold.auth);
  fail('main_auth', ['operator', 'viewer', 'foreign'].every(name => {
    const row = mainAuth[name];
    return row && row.authMode === 'oidc' && row.signedViewerRole === true &&
      row.sessionFromNativeCallback === true && row.reusedGenuineAuth === false &&
      row.codeFlows === 1 && row.exchangePaths?.some(x => x.path === '/api/auth/callback/keycloak' && x.status === 302);
  }) && main.auth.reduce((n, x) => n + x.codeFlows, 0) === 3, 'expected three real OIDC callback code flows');
  fail('cold_auth_reuse', ['operator', 'viewer', 'foreign'].every(name => {
    const row = coldAuth[name];
    return row && row.sub === mainAuth[name].sub && row.sessionFromNativeCallback === true &&
      row.reusedGenuineAuth === true && row.codeFlows === 0;
  }) && cold.auth.reduce((n, x) => n + x.codeFlows, 0) === 0 &&
    packet.coldAuthentication?.sessionValidation?.includes('Keycloak JWKS validation') &&
    packet.coldAuthentication?.noPersistedSessionOrSecret === true, 'cold must reuse main callback sessions with JWKS validation and zero code flows');
}
function verify() {
  const main = json(paths.main), cold = json(paths.cold), freeze = json(paths.freeze),
    packet = json(paths.packet), monitor = json(paths.monitor);
  const freezeSha = inputs[paths.freeze], packetSha = inputs[paths.packet];
  fail('current_freeze', freezeSha === expectedFreezeSha && freeze.planId === main.planId &&
    same(freeze.sourcePins, main.freeze.sourcePins) && Object.keys(freeze.sourcePins).length === 1409,
    'freeze SHA, plan, receipt pin map, or pin count changed');
  let pins = 0;
  for (const [relative, expected] of Object.entries(freeze.sourcePins)) { capturePin(relative, expected); pins++; }
  fail('all_source_pins', pins === 1409);

  const custody = freeze.hierarchyBuildCustody;
  const pairRows = custody.selectedPairs;
  fail('build_receipt_map', custody.actualConsumerPairCount === 535 && pairRows.length === 535 &&
    custody.builds.length === 3 && custody.maps.length === 3, 'expected the actual 535-pair, three-build proof');
  for (const build of custody.builds) {
    fail('build_' + build.service, capturePin(build.path, build.sha256) === build.sha256 &&
      capturePin(build.log, build.logSHA256) === build.logSHA256 && build.nativeExit === 0);
    const receipt = json(build.path);
    fail('build_receipt_' + build.service, receipt.nativeExit === 0 &&
      (receipt.service === undefined || receipt.service === build.service));
  }
  for (const map of custody.maps) {
    capturePin(map.path, map.sha256);
    const sourceRows = pairRows.filter(pair => pair.custody === 'root_actual_build_postbuild_compiler_mapping:' + map.service);
    fail('map_' + map.service, sourceRows.length > 0 && sourceRows.every(pair =>
      capturePin(pair.source, pair.sourceSHA) === pair.sourceSHA &&
      capturePin(pair.dist, pair.distSHA) === pair.distSHA));
  }
  const hierarchy = freeze.currentNativeHierarchyProof;
  capturePin(hierarchy.path, hierarchy.sha256);
  const hierarchyReceipt = json(hierarchy.path);
  fail('native_hierarchy', hierarchy.nativeExit === 0 && hierarchy.cases === 13 &&
    hierarchy.authCalls === 0 && hierarchy.businessWrites === 0 && hierarchy.resourcesClosed === true &&
    hierarchyReceipt.completed === true && hierarchyReceipt.resourcesClosed === true);

  const monitorSha = inputs[paths.monitor];
  fail('root_supervisor', monitor.passed === true && monitor.nativeExit === 0 && monitor.closed === true &&
    monitor.identityEstablished === true && !monitor.signal && !monitor.abortReason && !monitor.error &&
    monitor.freezeSHA === expectedFreezeSha);
  fail('receipts_closed', main.completed === true && main.phaseComplete === true && main.resourcesClosed === true &&
    main.cold?.exitCode === 0 && main.cold?.stderrBytes === 0 && cold.completed === true && cold.resourcesClosed === true);

  fail('original_graph_unchanged', same(main.originalWholeBefore, main.originalWholeAfter));
  const cloneChanged = Object.keys(main.ownedWholeAfter).filter(name =>
    !same(main.ownedWholeAfter[name], main.ownedWholeAfterCleanup[name]));
  const legal = cold.legalMetadataQualification;
  fail('qualified_clone_metadata_only', same(cloneChanged, ['legal_documents']) &&
    legal?.source === 'services/legal/src/legal.service.ts:297 ensureDefaultDocuments plus timestamps:true LegalDocumentSchema' &&
    legal.beforeWhole?.sha256 === main.ownedWholeAfter.legal_documents.sha256 &&
    legal.afterWhole?.sha256 === main.ownedWholeAfterCleanup.legal_documents.sha256 &&
    legal.beforeWhole.count === 3 && legal.afterWhole.count === 3 &&
    legal.semanticSha256 === 'f48aff585a02293dde65753cda4d6ab07abd10eab74c6b8dfe713dfdb959081c' &&
    legal.changedRows.length === 3 && legal.changedRows.every(row => row.field === 'updatedAt') &&
    main.legalAdmission?.sourceProvenDefaultDocumentUpdatedAtWrites === true,
    'only the three source-qualified default-document updatedAt fields may differ');
  const common = ['personId', 'matchId', 'alertId', 'recordingId', 'cameraId', 'siteId', 'clipSha256', 'reportId', 'reportSha256'];
  fail('same_business_chain', main.chain.length === 2 && cold.chain.length === 2 && main.chain.every((row, i) =>
    common.every(key => row[key] === cold.chain[i][key]) && row.profileTotal === 1 && row.periodMatches === 1 &&
    row.rangeStatus === 206 && row.selectedOffsetSeconds === 5 &&
    row.offsetSelection.includes('explicit native media fragment') && row.offsetSelection.includes('no automatic Alert seek claim') &&
    row.landing?.width === 1280 && row.landing?.height === 720 && row.landing?.duration === 16.466667 && row.landing.currentTime >= 5));
  const chain = main.chain[0];
  fail('owned_clip_and_pdf', main.physicalMedia?.clipSha256 === chain.clipSha256 &&
    main.physicalMedia?.clipBytes === 4392489 && main.reportFrozen?.artifact?.sha256 === chain.reportSha256 &&
    main.reportFrozen?.artifact?.contentType === 'application/pdf' && main.reportFrozen?.artifact?.sizeBytes === 4837 &&
    chain.clipSha256 === 'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f' &&
    chain.reportSha256 === 'db819e8a9d3cc9185302403fdfc1a12ea6b6e4189b2140f0a453f1e2b8a20768' &&
    capturePin(main.recordingProvenance.media.file, chain.clipSha256) === chain.clipSha256);
  const viewer = main.denials.find(row => row.human === 'viewer');
  const foreign = main.denials.find(row => row.human === 'foreign');
  fail('negative_authorization', viewer?.denied?.some(row => row.action === 'watchlist.people.write' && row.status === 403) &&
    ['watchlist/', 'alerts/incidents/', 'recordings/', 'media/recordings/', 'reports/'].every(prefix =>
      foreign?.denied?.some(row => row.route.startsWith(prefix) && row.status === 404)) &&
    foreign?.denied?.some(row => row.route.startsWith('analytics/infrastructure?siteId=owned-site') && row.status === 403));
  fail('no_iam_writes', Array.isArray(main.iamMutations) && main.iamMutations.length === 0);

  const output = {
    status: Object.values(checks).every(Boolean) ? 'pass' : 'fail',
    scope: 'completed W06 main plus independent cold receipts; local evidence only',
    checks,
    custody: { inputSha256: inputs, freezeSha256: freezeSha, packetSha256: packetSha, monitorSha256: monitorSha, sourcePins: pins, buildPairs: pairRows.length },
    proof: {
      main: { completed: main.completed, resourcesClosed: main.resourcesClosed, codeFlows: 3 },
      cold: { completed: cold.completed, resourcesClosed: cold.resourcesClosed, reusedSessions: 3, codeFlows: 0 },
      chain: { matchId: chain.matchId, alertId: chain.alertId, clipSha256: chain.clipSha256, reportSha256: chain.reportSha256, explicitSeekSeconds: 5, profileTotal: 1, periodMatches: 1 },
      originalWholeGraphExact: same(main.originalWholeBefore, main.originalWholeAfter),
      cloneChangedCollections: cloneChanged,
      nativeHierarchy: { cases: hierarchy.cases, authCalls: hierarchy.authCalls, businessWrites: hierarchy.businessWrites },
    },
    limitations: ['No phone, staging, provider, cloud-signing, live-capture, or inference-accuracy claim.'],
  };
  const destination = path.join(__dirname, 'W06-final-independent-verification.json');
  fs.writeFileSync(destination, JSON.stringify(output, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ status: output.status, failed: Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name), pins, buildPairs: pairRows.length, output: path.relative(root, destination) }) + '\n');
  if (output.status !== 'pass') process.exitCode = 1;
}

try { verify(); } catch (error) {
  const destination = path.join(__dirname, 'W06-final-independent-verification.json');
  fs.writeFileSync(destination, JSON.stringify({ status: 'fail', checks, error: error.message, custody: { inputSha256: inputs }, scope: 'local evidence only' }, null, 2) + '\n');
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}

import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {assertRetainedBaselineDescriptor, assertRetainedBaselinePacket, qualifyRetainedOrigin, retainedOriginQualificationStats,
  RETAINED_ARCHIVE_TRANSPORTS, authorizeRetainedArchiveTransport} from './retained-baseline-origins.mjs';
import {mergeFirstPartyBuildEvidence} from './merge-first-party-build-evidence.mjs';
import {buildImageSigningManifest} from './generate-image-signing-manifest.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
test('closed transport permits all seven original generation/hash tuples only in their reviewed private lane', () => {
  assert.equal(RETAINED_ARCHIVE_TRANSPORTS.length, 7);
  for (const [uri, sha256] of RETAINED_ARCHIVE_TRANSPORTS) {
    const destination = '/run/veyviz-private/inputs/retained-archive.tar.gz';
    const template = {kind: 'root-reviewed-cloud-component-selection-v1', rootReviewed: true, lane: 'dashboardConfig', selectedImages: {
      kind: 'dashboard-retained-images-configuration-runtime-follow-up', rootReviewed: true, dashboardRuntimeActivation: {},
      retainedBaselineOrigins: {kind: 'closed-retained-baseline-origins-v1', rootReviewed: true,
        baselineQualification: {archive: {path: destination, sha256}}, entries: []}}};
    assert(authorizeRetainedArchiveTransport({template, uri, sha256, destination}));
    for (const change of [{uri: uri.replace(/#\d+$/, '#1')}, {sha256: '0'.repeat(64)},
      {uri: uri.replace('gs://', 'gs://other-')}, {destination: '/run/veyviz-private/inputs/../escape'},
      {destination: '/tmp/archive.tar.gz'}])
      assert.throws(() => authorizeRetainedArchiveTransport({template, uri, sha256, destination, ...change}));
    const oldLane = structuredClone(template); oldLane.lane = 'Reports1';
    assert.throws(() => authorizeRetainedArchiveTransport({template: oldLane, uri, sha256, destination}));
    const unreferenced = structuredClone(template); unreferenced.selectedImages.retainedBaselineOrigins.baselineQualification.archive.path += '.other';
    assert.throws(() => authorizeRetainedArchiveTransport({template: unreferenced, uri, sha256, destination}));
  }
});

function fixture() {
  const files = new Map(), write = (name, value) => {
    const bytes = Buffer.from(JSON.stringify(value)); files.set(name, bytes); return {path: name, sha256: hash(bytes)};
  };
  const native = {id: '00000000-0000-0000-0000-000000000001', status: 'SUCCESS', projectId: 'veyviz-staging',
    source: {connectedRepository: {revision: 'a'.repeat(40)}}, substitutions: {_SOURCE_REVISION: 'a'.repeat(40), _RELEASE_CONFIG_DIGEST: 'b'.repeat(64)},
    results: {images: [{name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/web:test', digest: 'sha256:' + 'c'.repeat(64)}]}};
  const record = {key: 'web', imageRef: native.results.images[0].name.split(':')[0] + '@' + native.results.images[0].digest,
    classification: 'first-party', originBuildId: native.id, sourceRevision: '', releaseConfigDigest: '', mirroredSource: 'NONE'};
  const descriptor = {entries: [{key: 'web', imageRef: record.imageRef, nativeBuild: write('native.json', native),
    provenance: {kind: 'connected-native-bare-config-v1', rawConfigDigest: 'b'.repeat(64), canonicalConfigDigest: 'sha256:' + 'b'.repeat(64)}}]};
  return {native, record, descriptor, files, read: pin => files.get(pin.path)};
}

test('retained bare configuration comparison preserves native bytes and returns typed provenance', () => {
  const f = fixture(), before = JSON.stringify(f.native);
  const result = qualifyRetainedOrigin({}, f.record, f.native, f.read, f.descriptor);
  assert.equal(result.releaseConfigDigest, 'sha256:' + 'b'.repeat(64));
  assert.equal(result.historicalProvenance.rawConfigDigest, 'b'.repeat(64));
  assert.equal(JSON.stringify(f.native), before);
});

test('retained exception rejects altered native status, source, digest, synthetic receipt, duplicate result and malformed hash', () => {
  for (const mutate of [f => f.native.status = 'FAILURE', f => f.native.projectId = 'other',
    f => f.native.evidenceType = 'derived', f => f.native.results.images.push({...f.native.results.images[0]}),
    f => f.native.results.images[0].digest = 'sha256:' + 'd'.repeat(64),
    f => f.native.source.connectedRepository.revision = 'e'.repeat(40),
    f => f.descriptor.entries[0].provenance.canonicalConfigDigest = 'sha256:' + 'e'.repeat(64)]) {
    const f = fixture(); mutate(f);
    assert.throws(() => qualifyRetainedOrigin({}, f.record, f.native, f.read, f.descriptor));
  }
});

test('typed retained evidence cannot be omitted from an unsigned iteration or used for an unrelated image', () => {
  const f = fixture();
  assert.throws(() => qualifyRetainedOrigin({kind: 'unsigned-staging-runtime-iteration-v1'}, f.record, f.native, f.read, f.descriptor), /omitted|changed/);
  const result = qualifyRetainedOrigin({}, f.record, f.native, f.read, f.descriptor);
  assert.deepEqual(qualifyRetainedOrigin({kind: 'unsigned-staging-runtime-iteration-v1'}, result, f.native, f.read, f.descriptor), result);
  assert.equal(qualifyRetainedOrigin({}, {...f.record, imageRef: 'another'}, f.native, f.read, f.descriptor), null);
  assert.throws(() => assertRetainedBaselineDescriptor({retainedBaselineOrigins: {}, ordinaryComponentReuse: {}}, f.read), /only/);
});

// The release-owner command MUST set this variable to the portable original-evidence fixture.
// Plain unit checks alone do not qualify archive/baseline compatibility.
if (process.env.RETAINED_ORIGIN_FIXTURE) {
  const filename = path.resolve(process.env.RETAINED_ORIGIN_FIXTURE), root = path.dirname(filename);
  const actual = JSON.parse(fs.readFileSync(filename));
  const read = pin => fs.readFileSync(path.resolve(root, pin.path));
  test('actual225 canonical source and all19 exceptional originals qualify without SDK mutation', () => {
    const started = Date.now(), beforeStats = retainedOriginQualificationStats();
    const descriptor = assertRetainedBaselineDescriptor(actual.context, read);
    assert.equal(descriptor.entries.length, 19);
    for (const row of actual.records) {
      const native = JSON.parse(read(row.nativeBuild)), before = JSON.stringify(native);
      const qualified = qualifyRetainedOrigin(actual.context, row.record, native, read, descriptor);
      assert(qualified.historicalProvenance); assert.equal(JSON.stringify(native), before);
      if (qualified.historicalProvenance.kind === 'qualified-source-archive-v1') {
        assert.equal(qualified.sourceRevision, null); assert.equal(qualified.releaseConfigDigest, null);
      }
    }
    const stats = retainedOriginQualificationStats(), elapsedMs = Date.now() - started;
    assert(stats.archiveProcesses - beforeStats.archiveProcesses <= 12, 'Archive checks regressed to per-leaf subprocesses');
    assert(elapsedMs < 180000, 'Actual retained qualification exceeded its three-minute preparation budget');
    console.log(JSON.stringify({retainedQualificationElapsedMs: elapsedMs,
      archiveProcesses: stats.archiveProcesses - beforeStats.archiveProcesses,
      archiveInputBytes: stats.archiveInputBytes - beforeStats.archiveInputBytes}));
  });
  test('actual baseline rejects stale revision, altered native pin, archive generation and omitted propagation', () => {
    for (const mutate of [x => x.retainedBaselineOrigins.baseline.revision = 224,
      x => x.retainedBaselineOrigins.entries[0].nativeBuild.sha256 = '0'.repeat(64),
      x => x.retainedBaselineOrigins.baselineQualification.archive.sha256 = '0'.repeat(64)]) {
      const context = structuredClone(actual.context); mutate(context);
      assert.throws(() => assertRetainedBaselineDescriptor(context, read));
    }
    assert.throws(() => assertRetainedBaselinePacket({selectedImages: actual.context}, {}, read, () => ''), /propagation/);
  });
  test('225 origin anchor admits226 settings and the remaining legacy intersection after five strict replacements', () => {
    const context = structuredClone(actual.context), local = new Map();
    const readStage = pin => local.get(pin.path) ?? read(pin);
    const bind = (name, value) => {
      const bytes = Buffer.from(JSON.stringify(value)); local.set(name, bytes); return {path: name, sha256: hash(bytes)};
    };
    const values = JSON.parse(read(context.retainedBaselineOrigins.baseline.values));
    values.dashboardRuntime = {streamEnabled: '1', exactCrossingEnabled: 'true', trialScope: 'gated-community:aluva-ekm'};
    context.retainedBaselineOrigins.baseline.revision = 226;
    context.retainedBaselineOrigins.baseline.values = bind('stage226-values.json', values);
    context.retainedBaselineOrigins.baseline.manifest = bind('stage226-current-manifest.json', {capturedRevision: 226, settings: values.dashboardRuntime});
    context.retainedBaselineOrigins.baseline.hooks = bind('stage226-current-hooks.json', {capturedRevision: 226});
    assert.equal(assertRetainedBaselineDescriptor(context, readStage).entries.length, 19);
    assert.throws(() => assertRetainedBaselinePacket({selectedImages: context, hub: {revision: 227}},
      {retainedBaselineOrigins: context.retainedBaselineOrigins}, readStage, () => ''), /revision/);
    const replacements = ['topology-service', 'analytics-service', 'api-gateway', 'web', 'reports-service'];
    for (const key of replacements) values.images[key] = {...values.images[key], digest: 'sha256:' + 'f'.repeat(64)};
    context.retainedBaselineOrigins.baseline.values = bind('stage226-modern-values.json', values);
    const oldWeb = context.retainedBaselineOrigins.entries.find(entry => entry.key === 'web');
    context.retainedBaselineOrigins.entries = context.retainedBaselineOrigins.entries.filter(entry => !replacements.includes(entry.key));
    assert.equal(assertRetainedBaselineDescriptor(context, readStage).entries.length, 14);
    context.retainedBaselineOrigins.entries.push(oldWeb);
    assert.throws(() => assertRetainedBaselineDescriptor(context, readStage), /intersection/);
    context.retainedBaselineOrigins.entries.pop();
    context.retainedBaselineOrigins.baselineQualification.originalValues = bind('wrong-original-anchor.json', values);
    assert.throws(() => assertRetainedBaselineDescriptor(context, readStage), /anchor/);
  });
  test('actual typed archive records survive maintained merger and signing manifest without modern source defaults', () => {
    const beforeStats = retainedOriginQualificationStats();
    const descriptor = assertRetainedBaselineDescriptor(actual.context, read);
    const reuse = actual.reuse.map(row => {
      const original = actual.records.find(item => item.record.key === row.image);
      if (!original) return row;
      const record = qualifyRetainedOrigin(actual.context, original.record, JSON.parse(read(original.nativeBuild)), read, descriptor);
      return {...row, from: record.sourceRevision, releaseConfigDigest: record.releaseConfigDigest, historicalProvenance: record.historicalProvenance};
    });
    const merged = mergeFirstPartyBuildEvidence({reuse, registry: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz'});
    assert(merged.valid, JSON.stringify(merged.issues));
    const generated = buildImageSigningManifest({firstPartyBuild: merged.evidence,
      externalBuild: JSON.parse(read(actual.externalBuild)), externalEvidence: JSON.parse(read(actual.externalEvidence))});
    assert(generated.valid); assert.equal(generated.records.length, 38);
    const integration = generated.records.find(row => row.key === 'integration-dispatcher');
    assert.equal(integration.historicalProvenance.kind, 'qualified-source-archive-v1');
    assert.notEqual(integration.sourceRevision, '400a92a6420b3aa30bbd863b5aca9210836048e7');
    const afterStats = retainedOriginQualificationStats();
    assert.equal(afterStats.archiveProcesses, beforeStats.archiveProcesses, 'Verified immutable archive evidence must reuse its checksum-bound cache');
    assert(afterStats.originCacheHits >= beforeStats.originCacheHits + 5, 'All five archive origins must reuse verified source proof');
  });
}

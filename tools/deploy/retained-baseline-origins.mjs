import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (actual, expected, message) => assert.deepEqual(canonical(actual), canonical(expected), message);
const exactKeys = (value, keys, message) => equal(Object.keys(value ?? {}).sort(), [...keys].sort(), message);
const pinBytes = (pin, readPin) => {
  assert(pin && typeof pin.path === 'string' && /^[a-f0-9]{64}$/.test(pin.sha256 ?? ''), 'Retained original pin required');
  const raw = readPin(pin), bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  assert(hash(bytes) === pin.sha256, 'Retained original bytes changed');
  return bytes;
};
const json = (pin, readPin) => JSON.parse(pinBytes(pin, readPin));
const imageRef = image => image.repository + '@' + image.digest;
const uri = storage => `gs://${storage.bucket}/${storage.object}#${storage.generation}`;
const EXCEPTION_KEYS = ['alerts-service', 'analytics-service', 'api-gateway', 'cloud-processor', 'device-identity-service',
  'forensics-service', 'iam-service', 'integration-dispatcher', 'lpr-service', 'mobile-experience-service', 'mqtt-bridge',
  'operations-ledger-service', 'recordings-service', 'reports-service', 'runtime-config-controller', 'tenancy-service',
  'topology-service', 'watchlist-service', 'web'];

export const RETAINED_ARCHIVE_TRANSPORTS = Object.freeze([
  ['gs://veyviz-staging_cloudbuild/source/alerts-image-only-5ff880eae385a7c2b7edab6abbd479c9d836d6ff33dfab22e52315d5f94ad007.tar.gz#1792930462986643', '5ff880eae385a7c2b7edab6abbd479c9d836d6ff33dfab22e52315d5f94ad007'],
  ['gs://veyviz-staging_cloudbuild/source/1792137160.881051-1764777bb4d1435c9917ec75603e3970.tgz#1792137164592874', '2ade92e6efc5eb0064599d9efec93023e41e584f70057c3c17c1bc0a081f2d08'],
  ['gs://veyviz-staging-release-evidence/release-evidence/n100-client-release-20261014/watchlist-wake/watchlist-wake-20261014204830/source.tar.gz#1792011000255490', 'b2583299ca5c55b9f7629ebe2bfbc0c82c9a1ad8fdf004ac513eec6c7a41dbe4'],
  ['gs://veyviz-staging-release-evidence/release-evidence/n100-client-release-20261014/cloud/source/62e7e1620c0582eafa66eee7b383248efea33a131445d51f2b17b1dbc48d2b8a/source.tar.gz#1792004923882766', '62e7e1620c0582eafa66eee7b383248efea33a131445d51f2b17b1dbc48d2b8a'],
  ['gs://veyviz-staging-release-evidence/release-evidence/stg133-20261011-r01/acceptance-orchestration-r01/original22-20261012-machine/c01-live-resume-20261013/mqtt-r03-qualification/d26d2b2f-4607-4570-b50e-0ae0169d9d10/results/mqtt-source50-exact25-r02.tar.gz#1791881541189699', 'ec9f51bdcf23813550df0575e1a4f0962c805a3ffe7343cfeb2a2a12f5c22db4'],
  ['gs://veyviz-staging-release-evidence/release-evidence/acceptance-process-audit-20261013/execution/MQTT/transport/source/ec53a23747722ee652e612117600905a8d8b1b5ff8eaf15e210045783cbcf9e7/delta.tar.gz#1791949728854419', 'ec53a23747722ee652e612117600905a8d8b1b5ff8eaf15e210045783cbcf9e7'],
  ['gs://veyviz-staging-release-evidence/release-evidence/n100-client-release-20261014/mqtt-watchlist-gate/source/cf57dbaf9c698c7e80885548d9b5626d74c4ec55f57794a777b3c5ddc9e0197c/source.tar.gz#1792012783238750', 'cf57dbaf9c698c7e80885548d9b5626d74c4ec55f57794a777b3c5ddc9e0197c'],
].map(tuple => Object.freeze(tuple)));

// Transport authority only: the full original-source and current-baseline guards still run after capture.
export function authorizeRetainedArchiveTransport({template, uri, sha256, destination}) {
  assert(/^\/run\/veyviz-private\/inputs\/[A-Za-z0-9._/-]+$/.test(destination ?? '') && !destination.includes('..'),
    'Exact private retained transport destination required');
  assert(RETAINED_ARCHIVE_TRANSPORTS.some(tuple => tuple[0] === uri && tuple[1] === sha256), 'Unreviewed retained archive URI/generation/hash');
  assert(template?.kind === 'root-reviewed-cloud-component-selection-v1' && template.rootReviewed === true &&
    ['dashboardConfig', 'currentApplication5'].includes(template.lane), 'Retained archive transport requires one reviewed current lane');
  const selection = template.selectedImages, descriptor = selection?.retainedBaselineOrigins;
  assert(selection?.rootReviewed === true && descriptor?.kind === 'closed-retained-baseline-origins-v1' && descriptor.rootReviewed === true &&
    (template.lane === 'dashboardConfig'
      ? selection.kind === 'dashboard-retained-images-configuration-runtime-follow-up' && selection.dashboardRuntimeActivation && !selection.currentApplicationImageReuse
      : selection.kind === 'current-five-application-image-only-runtime-follow-up' && selection.currentApplicationImageReuse && !selection.dashboardRuntimeActivation),
    'Closed retained descriptor/lane required before archive transport');
  const pins = [descriptor.baselineQualification?.archive, ...(descriptor.entries ?? []).flatMap(entry =>
    [entry.provenance?.archive, entry.provenance?.delta?.archive])].filter(Boolean);
  assert(pins.some(pin => pin.path === destination && pin.sha256 === sha256), 'Archive is not referenced by reviewed retained evidence');
  return true;
}

export function assertRetainedBaselineDescriptor(context, readPin, {deferPrivateBaseline = false} = {}) {
  const descriptor = context.retainedBaselineOrigins;
  if (!descriptor) return null;
  assert(Boolean(context.dashboardRuntimeActivation) !== Boolean(context.currentApplicationImageReuse),
    'Retained compatibility belongs only to one Dashboard/current-application lane');
  assert(!['ordinaryComponentReuse', 'homeComponentReuse', 'identityComponentReuse', 'gatewayComponentReuse',
    'topologyAnalyticsComponentReuse', 'reportsComponentReuse', 'reportsContainmentHold'].some(key => context[key]),
    'Retained compatibility cannot widen historical component authority');
  assert(descriptor.kind === 'closed-retained-baseline-origins-v1' && descriptor.rootReviewed === true,
    'Explicit retained baseline authority required');
  exactKeys(descriptor, ['kind', 'rootReviewed', 'baseline', 'baselineQualification', 'entries'], 'Unknown retained authority');
  exactKeys(descriptor.baseline, ['revision', 'values', 'manifest', 'hooks'], 'Exact retained baseline required');
  assert(Number.isSafeInteger(descriptor.baseline.revision) && descriptor.baseline.revision >= 225,
    'Retained compatibility requires a current captured baseline descended from225');
  const live = json(descriptor.baseline.values, readPin);
  if (!deferPrivateBaseline) { pinBytes(descriptor.baseline.manifest, readPin); pinBytes(descriptor.baseline.hooks, readPin); }
  const original = qualifyBaseline225(descriptor, readPin);
  assert(Array.isArray(descriptor.entries) && descriptor.entries.length <= 19,
    'Enumerated retained exceptions required');
  const seen = new Set();
  for (const entry of descriptor.entries) {
    exactKeys(entry, ['key', 'imageRef', 'nativeBuild', 'provenance'], 'Unknown retained exception');
    assert(EXCEPTION_KEYS.includes(entry.key) && !seen.has(entry.key) && live.images?.[entry.key] &&
      imageRef(live.images[entry.key]) === entry.imageRef && original.images?.[entry.key] && imageRef(original.images[entry.key]) === entry.imageRef,
      'Retained exception is duplicated or outside original225/current exact image intersection');
    seen.add(entry.key); pinBytes(entry.nativeBuild, readPin);
  }
  return descriptor;
}

export function assertRetainedBaselinePacket(packet, iteration, readPin, resourceHash) {
  equal(iteration.retainedBaselineOrigins, packet.selectedImages.retainedBaselineOrigins, 'Retained authority propagation changed');
  const descriptor = assertRetainedBaselineDescriptor(packet.selectedImages, readPin);
  if (!descriptor) return;
  assert(packet.hub.revision === descriptor.baseline.revision, 'Retained baseline revision changed');
  equal(json(packet.hub.values, readPin), json(descriptor.baseline.values, readPin), 'Retained baseline values changed');
  for (const name of ['manifest', 'hooks']) assert(hash(pinBytes(packet.hub[name], readPin)) ===
    hash(pinBytes(descriptor.baseline[name], readPin)), 'Retained baseline resource hash changed');
}

const counters = {archiveProcesses: 0, archiveInputBytes: 0, baselineCacheHits: 0, originCacheHits: 0};
export const retainedOriginQualificationStats = () => ({...counters});
const baselineCache = new Map(), originCache = new Map();
const PYTHON_LEAVES = `import sys,json,tarfile,base64
wanted=json.loads(sys.argv[1])
assert isinstance(wanted,list) and len(wanted)<=4096
def clean(name):
 name=name[2:] if name.startswith('./') else name
 assert name and not name.startswith('/') and '..' not in name.split('/') and '\\\\' not in name
 return name
wanted=set(clean(name) for name in wanted)
out={name:None for name in wanted}; seen=set(); total=0
with tarfile.open(fileobj=sys.stdin.buffer,mode='r|gz') as archive:
 for member in archive:
  name=clean(member.name.rstrip('/'))
  if name not in wanted: continue
  assert name not in seen and member.isfile() and member.size<=16777216
  seen.add(name); total+=member.size; assert total<=67108864
  content=archive.extractfile(member).read(); assert len(content)==member.size
  out[name]=base64.b64encode(content).decode('ascii')
sys.stdout.write(json.dumps(out,separators=(',',':')))
`;

// No files are extracted. Each manifest-derived set is read in one private streaming subprocess.
function archiveReader(loadBytes, initialBytes) {
  let input = initialBytes;
  const leaves = new Map();
  const prime = names => {
    const wanted = [...new Set(names)].filter(name => !leaves.has(name));
    if (!wanted.length) return;
    assert(wanted.length <= 4096, 'Bounded retained source leaf set required');
    const bytes = input ?? loadBytes();
    counters.archiveProcesses++; counters.archiveInputBytes += bytes.length;
    let output;
    try { output = execFileSync('python3', ['-c', PYTHON_LEAVES, JSON.stringify(wanted)],
      {input: bytes, maxBuffer: 96 * 1024 * 1024}); } finally { input = null; }
    for (const [name, value] of Object.entries(JSON.parse(output))) leaves.set(name, value === null ? null : Buffer.from(value, 'base64'));
  };
  const leaf = name => { prime([name]); return leaves.get(name); };
  return {leaf, prime};
}

function sourceArchive(native, provenance, readPin) {
  const storage = native.sourceProvenance?.resolvedStorageSource;
  assert(storage && /^\d+$/.test(String(storage.generation)), 'Immutable native archive generation required');
  equal(native.source?.storageSource, storage, 'Native source generation changed');
  const bytes = pinBytes(provenance.archive, readPin), checksum = provenance.archive.sha256, generationUri = uri(storage);
  const hashes = native.sourceProvenance?.fileHashes?.[generationUri]?.fileHash ?? [];
  assert(hashes.some(row => row.type === 'SHA256' && Buffer.from(row.value, 'base64').toString('hex') === checksum),
    'Original provider archive checksum required');
  return {checksum, generationUri, ...archiveReader(() => pinBytes(provenance.archive, readPin), bytes)};
}

function qualifyBaseline225(descriptor, readPin) {
  const proof = descriptor.baselineQualification;
  exactKeys(proof, ['nativeBuild', 'archive', 'sourceManifest', 'admission', 'runtimeProof', 'originalValues'], 'Original225 source qualification required');
  assert(proof.originalValues.sha256 === '62db8e5d225c4e23904e3a5785787b9cec1c9254ace4e87dfedf91809c5895d9',
    'Original225 immutable image/value anchor changed');
  const original = json(proof.originalValues, readPin);
  assert(Object.keys(original.images ?? {}).length === 38, 'Complete original225 image anchor required');
  const native = json(proof.nativeBuild, readPin), manifest = json(proof.sourceManifest, readPin);
  const admission = json(proof.admission, readPin), runtime = json(proof.runtimeProof, readPin);
  const cacheKey = hash(JSON.stringify(canonical({proof, nativeId: native.id})));
  if (baselineCache.has(cacheKey)) { counters.baselineCacheHits++; return original; }
  assert(native.id === 'c6edac32-f877-4a39-8547-eace7fe69159' && native.status === 'SUCCESS' && native.projectId === 'veyviz-staging' &&
    !native.evidenceType && admission.kind === 'qualified-alerts-image-only-cloud-submission-v1' &&
    admission.canonicalEntryPoint === 'tools/deploy/invoke-veyviz-staging-deploy.ps1', 'Original225 canonical native admission required');
  const archive = sourceArchive(native, proof, readPin);
  assert(archive.checksum === admission.sourceArchiveSha256 && archive.checksum === manifest.liveSourceArchiveSha256,
    'Original225 native source archive changed');
  equal(native.source, manifest.liveSource, 'Original225 source generation changed');
  assert(manifest.controlFiles?.length === 51, 'Complete225 source leaf inventory required');
  archive.prime([...manifest.controlFiles.map(row => row.path), 'baseline224/manifest.before.yaml', 'baseline224/hooks.before.yaml']);
  for (const row of manifest.controlFiles) {
    const bytes = archive.leaf(row.path);
    assert(bytes && hash(bytes) === row.sha256, 'Original225 qualified source leaf changed');
  }
  assert(runtime.helmRevision === 225 && runtime.status === 'alerts-only-image-update-proved' &&
    runtime.fullCurrentRenderBound === true && runtime.chartSemanticContentPreserved === true,
    'Original225 complete baseline proof required');
  const oldManifest = archive.leaf('baseline224/manifest.before.yaml'), oldHooks = archive.leaf('baseline224/hooks.before.yaml');
  const alert = runtime.images?.['alerts-service'];
  assert(oldManifest && oldHooks && alert?.fromDigest && alert?.toDigest &&
    hash(oldManifest.toString().split(alert.fromDigest).join(alert.toDigest)) === 'd78a42281328248f5e8af58e2ad31f18cf6f7b417f1b865ea809ef566e421daa' &&
    hash(oldHooks) === '0e4cdf8ffa1bedcec5ab3bc7589826e61433bb2cb8d87a402d58b9761d050e26',
    'Original225 historical manifest/hook qualification changed');
  baselineCache.set(cacheKey, JSON.stringify(original));
  return original;
}

function qualifyArchive(entry, native, readPin, baselineQualification) {
  const provenance = entry.provenance;
  exactKeys(provenance, ['kind', 'archive', 'qualification', 'delta'], 'Unknown retained archive evidence');
  const cacheKey = hash(JSON.stringify(canonical({entry, nativeId: native.id, native, baselineQualification})));
  if (originCache.has(cacheKey)) { counters.originCacheHits++; return JSON.parse(originCache.get(cacheKey)); }
  const archive = sourceArchive(native, provenance, readPin), qualificationBytes = pinBytes(provenance.qualification, readPin);
  const q = JSON.parse(qualificationBytes);
  let scope = {kind: 'original-archive-and-recorded-scoped-checks', fullProductAcceptance: false};
  if (entry.key === 'analytics-service' && native.id === '17f07311-cc85-4f1c-894a-fcf189a214c6') {
    assert(provenance.delta === null && hash(qualificationBytes) === '2e54dfd74760b5d735f55612dbcf4d90e02b7e49796fb9f04a480b3537f1378c',
      'Exact original Analytics terminal qualification required');
    assert(q.status === 'SUCCESS' && q.buildId === native.id && q.allSevenStepsPassed && q.qualifiedImage === entry.imageRef &&
      q.sourceArchiveSHA256 === archive.checksum && uri(q.source) === archive.generationUri &&
      q.sourceRevision === native.substitutions?._SOURCE_REVISION && q.sourceManifestSHA256 === native.substitutions?._SOURCE_MANIFEST_SHA256,
      'Analytics terminal/archive/native source join changed');
    assert(native.steps?.length === 7 && native.steps.every(step => step.status === 'SUCCESS'), 'Analytics native qualification steps incomplete');
    const manifestBytes = archive.leaf('.analytics-read/source-manifest.json');
    assert(manifestBytes && hash(manifestBytes) === q.sourceManifestSHA256, 'Analytics original source manifest changed');
    const manifest = JSON.parse(manifestBytes);
    assert(manifest.files?.length === 303 && manifest.controls?.length === 4, 'Analytics complete source input inventory required');
    archive.prime([...manifest.files, ...manifest.controls].map(row => row.path));
    for (const row of [...manifest.files, ...manifest.controls]) {
      const bytes = archive.leaf(row.path);
      assert(bytes && hash(bytes) === row.sha256, 'Analytics archive-qualified source leaf changed');
    }
    assert(q.verification?.passed && q.verification.sourceBytesVerifiedAfterImageBuild &&
      q.verification.priorQualificationSHA256 === '1a86a4576eae91beb5958058eff2401b483614f8cd6fd5204fa3ed26a3a0102b',
      'Analytics original post-build qualification join required');
  } else if (entry.key === 'integration-dispatcher' && native.id === '30308f52-9317-464e-b054-d99a3a0b789b') {
    assert(hash(qualificationBytes) === 'e739ca9ff3ce90bf73eef549c6d4d0e8259a33677fa85356fe22800af6ae32dc',
      'Exact original transport qualification required');
    const delta = provenance.delta;
    exactKeys(delta, ['archive', 'generationUri'], 'Exact transport delta evidence required');
    const deltaBytes = pinBytes(delta.archive, readPin), deltaHash = hash(deltaBytes);
    assert(/^gs:\/\/veyviz-staging-release-evidence\/.+#\d+$/.test(delta.generationUri) &&
      delta.generationUri === native.substitutions?._TRANSPORT_DELTA_URI &&
      deltaHash === native.substitutions?._TRANSPORT_DELTA_SHA256 && q.sourceGeneration === delta.generationUri.split('#')[1] &&
      q.sourceArchiveSHA256 === deltaHash && q.buildId === native.id && q.status === 'CHECKS_PASSED_IMAGES_BUILDING',
      'Transport base/delta/qualification join changed');
    assert(native.steps?.some(step => step.id === 'require-transport-checks' && step.status === 'SUCCESS'), 'Original native transport checks missing');
    const overlay = archiveReader(() => pinBytes(delta.archive, readPin), deltaBytes);
    assert(q.sourceLeaves?.length === 17, 'Complete transport source leaves required');
    overlay.prime(q.sourceLeaves.map(row => row.path));
    archive.prime(q.sourceLeaves.filter(row => overlay.leaf(row.path) === null).map(row => row.path));
    for (const row of q.sourceLeaves) {
      const bytes = overlay.leaf(row.path) ?? archive.leaf(row.path);
      assert(bytes && hash(bytes) === row.sha256, 'Qualified base-plus-delta source leaf changed');
    }
  } else {
    const known = {
      'device-identity-service': ['4a90b9d3-f4c3-42d9-8bcf-8ffc53c4f762', 'wake-source-manifest.json', '4ed8d9aad9802abaffcc02ea73699d70ed3bb089796ba7cd335cb0b5879030b9', 10],
      'forensics-service': ['22d72e33-a7fb-489a-b699-b001a5ee4a08', 'source-manifest.json', '2abd9b2d6684feb9f45661a608330f2070afe62d5b67249d7eba7eba71f29eae', 2816],
      'mqtt-bridge': ['3797a204-9899-4ce8-a0d7-0a3470b44f04', 'source-manifest.json', '07fde1956c4ddd7684701725e5617b5da751fed58d1defe1a149190ef3346b8d', 158],
    }[entry.key];
    assert(known && native.id === known[0] && provenance.delta === null && archive.checksum === native.substitutions?._SOURCE_ARCHIVE_SHA256,
      'Retained archive qualification is unproved for this exact image/build');
    const manifestBytes = archive.leaf(known[1]);
    assert(manifestBytes && hash(manifestBytes) === known[2], 'Exact original source manifest required');
    const manifest = JSON.parse(manifestBytes);
    const leaves = manifest.files ?? Object.entries(manifest.overlayFiles ?? {}).map(([path, sha256]) => ({path, sha256}));
    assert(leaves.length === known[3], 'Complete original scoped source inventory required');
    archive.prime([...leaves.map(row => row.path), ...(entry.key === 'forensics-service' ? ['reused-checks.actual.json'] : [])]);
    for (const row of leaves) {
      const bytes = archive.leaf(row.path);
      assert(bytes && hash(bytes) === row.sha256, 'Original archive source leaf changed');
    }
    if (entry.key !== 'forensics-service') assert(qualificationBytes.toString().trim() === '0', 'Original scoped checks status required');
    const gates = entry.key === 'device-identity-service'
      ? ['verify-owned-overlays', 'contracts-owner-caller-checks', 'retain-check-evidence', 'require-passed-checks']
      : ['verify-frozen-current-source', 'catalog-and-affected-owner-caller-checks', 'retain-catalog-and-check-receipts', 'require-passed-checks-before-images'];
    const buildIndex = native.steps?.findIndex(step => step.id === 'build-' + entry.key);
    assert(buildIndex > 0 && gates.every(id => native.steps.some((step, index) => index < buildIndex && step.id === id && step.status === 'SUCCESS')),
      'Original source/check gates must succeed before image build');
    if (entry.key === 'forensics-service') {
      const reusedBytes = archive.leaf('reused-checks.actual.json');
      assert(reusedBytes && hash(reusedBytes) === manifest.reusedCheckEvidenceSHA256 &&
        hash(reusedBytes) === 'b017e57a4dcddee033cccdfcda40ca87daaac83c7535ed9c81a744e4d8120d4c', 'Exact original scoped check reuse required');
      assert(hash(qualificationBytes) === hash(reusedBytes), 'Forensics qualification must preserve original archive bytes');
      const reused = JSON.parse(reusedBytes);
      assert(reused.status === 'REUSED_PASSED_SUBCHECKS_ONLY' && reused.buildAggregateStatus === 'FAILED_AT_GATEWAY_NULL_HOLD_COMPILATION' && reused.sourceScope?.length === 297,
        'Historical partial qualification must retain its limits');
      equal(reused.checks, {catalogTests: 10, deviceIdentityStandardTests: 235, forensicsFocusedTests: 96}, 'Historical passed subcheck scope changed');
      archive.prime(reused.sourceScope.map(row => row.path));
      for (const row of reused.sourceScope) assert(hash(archive.leaf(row.path) ?? Buffer.alloc(0)) === row.sha256, 'Reused qualified source scope changed');
      scope = {...scope, sourceManifestStatus: manifest.status, dirtyTrackedPaths: manifest.dirtyTrackedPaths,
        explicitAddedPaths: manifest.explicitAddedPaths, reusedBuildAggregateStatus: reused.buildAggregateStatus, passedScopedChecks: reused.checks};
    }
  }
  const result = {kind: 'qualified-source-archive-v1', nativeBuild: entry.nativeBuild,
    sourceGenerationUri: archive.generationUri, sourceArchiveSha256: archive.checksum, qualification: provenance.qualification,
    nativeSourceRevision: native.substitutions?._SOURCE_REVISION ?? null, scope};
  originCache.set(cacheKey, JSON.stringify(result));
  return result;
}

export function qualifyRetainedOrigin(context, record, native, readPin, descriptor = assertRetainedBaselineDescriptor(context, readPin)) {
  const entry = descriptor?.entries.find(row => row.imageRef === record.imageRef);
  if (!entry) return null;
  assert(entry.key === record.key && record.classification === 'first-party', 'Retained exception image identity changed');
  equal(json(entry.nativeBuild, readPin), native, 'Retained exception SDK original changed');
  assert(native.status === 'SUCCESS' && native.projectId === 'veyviz-staging' && !native.evidenceType && !native.imageOrigins && !native.sourceControlOnly,
    'Actual successful retained SDK required');
  const split = entry.imageRef.lastIndexOf('@');
  const images = native.results?.images?.filter(image => image.name.split(':')[0] === entry.imageRef.slice(0, split));
  assert(images?.length === 1 && images[0].digest === entry.imageRef.slice(split + 1), 'Exact retained native image result required');
  const sourceRevision = native.substitutions?._SOURCE_REVISION ?? null;
  const finish = result => {
    if (context.kind === 'unsigned-staging-runtime-iteration-v1' || record.historicalProvenance)
      equal(record.historicalProvenance, result.historicalProvenance, 'Retained typed provenance was omitted or changed');
    return result;
  };
  if (entry.provenance.kind === 'connected-native-bare-config-v1') {
    exactKeys(entry.provenance, ['kind', 'rawConfigDigest', 'canonicalConfigDigest'], 'Unknown retained hash compatibility');
    const raw = native.substitutions?._RELEASE_CONFIG_DIGEST;
    assert(/^[a-f0-9]{64}$/.test(raw ?? '') && raw === entry.provenance.rawConfigDigest &&
      entry.provenance.canonicalConfigDigest === 'sha256:' + raw && /^[a-f0-9]{40}$/.test(sourceRevision ?? '') &&
      native.source?.connectedRepository?.revision === sourceRevision, 'Exact retained native source/hash bytes changed');
    return finish({...record, sourceRevision, releaseConfigDigest: 'sha256:' + raw, historicalProvenance: {
      kind: 'connected-native-bare-config-v1', nativeBuild: entry.nativeBuild, rawConfigDigest: raw}});
  }
  assert(entry.provenance.kind === 'qualified-source-archive-v1', 'Unknown retained provenance type');
  const historicalProvenance = qualifyArchive(entry, native, readPin, descriptor.baselineQualification);
  return finish({...record, sourceRevision: null, releaseConfigDigest: null, historicalProvenance});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert(process.argv.length === 8 && process.argv[2] === '--authorize-transport', 'Exact retained transport arguments required');
    const [, , , templatePath, templateSha256, uri, sha256, destination] = process.argv;
    assert(/^\/run\/veyviz-private\/inputs\/[A-Za-z0-9._/-]+$/.test(templatePath) && !templatePath.includes('..') &&
      /^[a-f0-9]{64}$/.test(templateSha256), 'Private SHA-pinned local component template required');
    const bytes = fs.readFileSync(templatePath);
    assert(hash(bytes) === templateSha256, 'Local component template changed before transport');
    authorizeRetainedArchiveTransport({template: JSON.parse(bytes), uri, sha256, destination});
    process.stdout.write('{"authorized":true}\n');
  } catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
}

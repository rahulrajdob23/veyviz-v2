'use strict';
// One exact review-only delta and real DTO check. It never edits frozen source or starts owners.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict'), crypto = require('node:crypto'), { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../../..'), sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const leaf = 'artifacts/workflow-recovery-20261001/execution/';
const dto = 'services/api-gateway/src/dto/lpr.dto.ts', spec = 'services/api-gateway/src/dto/lpr.dto.spec.ts';
function replace(source, before, after) { assert.equal(source.split(before).length, 2, 'one exact successor source anchor:' + before.slice(0, 100)); return source.replace(before, after); }
function candidates() {
  const edits = [
    [leaf + 'applying-human/Applying-human-identity.cjs', [
      ['async function provision({ keycloakBase, webUrl, cleanup, receipt, privateState }) {', 'async function provision({ keycloakBase, webUrl, cleanup, receipt, privateState, c06Foreign = false, existingWebSecret }) {'],
      ['assert.equal(receipt.tenantId, c.selected.tenantId);', "assert.equal(receipt.tenantId, c06Foreign ? c.selected.tenantId + '-c06-foreign' : c.selected.tenantId); if (c06Foreign) assert(typeof existingWebSecret === 'string' && existingWebSecret.length >= 32, 'same native confidential web client secret required');"],
      ["roles: ['viewer', 'admin']", "roles: c06Foreign ? ['viewer'] : ['viewer', 'admin']"],
      ["const webSecret = crypto.randomBytes(32).toString('base64url'), representation", "const webSecret = c06Foreign ? existingWebSecret : crypto.randomBytes(32).toString('base64url'), representation"],
      ["for (const signedRole of ['viewer', 'admin'])", "for (const signedRole of (c06Foreign ? ['viewer'] : ['viewer', 'admin']))"],
      ["key: 'applying-' + signedRole, realm", "key: c06Foreign ? 'c06-foreign-viewer' : 'applying-' + signedRole, realm"]
    ]],
    [leaf + 'cross-feature/C03-C05-native-graph-20261006.cjs', [
      ['async function prepare({ receipt, cleanup, guard, privateState, save })', 'async function prepare({ receipt, cleanup, guard, privateState, save, freeze })'],
      ["  const tls = await require('../applying-human/Applying-human-tls.cjs').start", "  if (process.env.C06_C07_ATTACH === 'approved') await require('./C06-C05-native-role-handoff-20261007.cjs').prepare({ auth, iam, webUrl, cleanup, receipt, privateState, freeze, prefix: process.env.C01_C02_ROOT_PREFIX, save });\n  const tls = await require('../applying-human/Applying-human-tls.cjs').start"]
    ]],
    [leaf + 'cross-feature/C03-C05-native-main-20261006.cjs', [
      ["const freeze=admit(),chain=process.env.C03_C05_CHAIN,prefix=path.resolve(process.env.C01_C02_ROOT_PREFIX);", "const freeze=admit(),chain=process.env.C03_C05_CHAIN,prefix=path.resolve(process.env.C01_C02_ROOT_PREFIX);assert(!process.env.C06_C07_ATTACH||process.env.C06_C07_ATTACH==='approved');if(process.env.C06_C07_ATTACH==='approved')assert.equal(chain,'C05');"],
      ['.prepare({receipt,cleanup,guard,privateState:{},save}),{chromium}', '.prepare({receipt,cleanup,guard,privateState:{},save,freeze}),{chromium}'],
      ["const proof=await require('./C03-C05-native-effects-20261006.cjs').run({graph,session,receipt,guard,save,cleanup,chain});", "const proof=process.env.C06_C07_ATTACH==='approved'?await require('./C06-C05-native-role-handoff-20261007.cjs').runChains({graph,browser,session,receipt,cleanup,guard,save,freeze,prefix}):await require('./C03-C05-native-effects-20261006.cjs').run({graph,session,receipt,guard,save,cleanup,chain});"]
    ]],
    [dto, [["  recording: LprMediaPointerSchema.optional(),", "  recording: LprMediaPointerSchema.extend({\n    id: z.string().trim().min(1).max(512).refine(\n      (value) => !/^(?:https?|gs|s3):|[\\\\/]/i.test(value),\n      'Opaque recording id is required',\n    ).optional(),\n  }).optional(),"]]],
    [spec, [["describe('LPR DTO contracts', () => {", "describe('LPR DTO contracts', () => {\n  it('preserves an optional opaque recording owner id without accepting a URL as identity', () => {\n    const input = { timestamp: 1_781_222_400_000, camera: { id: 'camera-1' }, agent: { id: 'client-1' }, plate: { text: 'MH12AB1234' }, snapshot: { bucket: 'private-evidence', objectKey: 'tenant-a/frame.jpg' }, recording: { id: 'rec-owner-1', publicUrl: 'https://private.invalid/clip.mp4' } };\n    expect(LprRecognitionIngestSchema.parse(input).recording?.id).toBe('rec-owner-1');\n    for (const id of ['', '  ', 'https://private.invalid/clip.mp4', 'gs:bucket', 'tenant-a/clip.mp4']) expect(LprRecognitionIngestSchema.safeParse({ ...input, recording: { ...input.recording, id } }).success).toBe(false);\n    const { id: _id, ...legacy } = input.recording;\n    expect(LprRecognitionIngestSchema.parse({ ...input, recording: legacy }).recording).toEqual(legacy);\n  });"]]],
    [leaf + 'cross-feature/C03-C05-native-effects-20261006.cjs', [
      ["assert(indexed);proof.recording.nativeIndex=indexed;", "assert(indexed);assert.equal(indexed.id,recordingId);assert.equal(indexed.tenantId,tenantId);assert.equal(indexed.cameraId,fixture.camera.id);proof.recording.nativeIndex=indexed;proof.recording.opaqueOwnerBeforeRecognition={id:indexed.id,tenantId:indexed.tenantId,cameraId:indexed.cameraId,sha256:sha(JSON.stringify(indexed))};"],
      ["recording:{publicUrl:media.retained.clipUrl", "recording:{id:recordingId,publicUrl:media.retained.clipUrl"],
      ["sourceField:'supported public LprRecognitionIngestSchema.recording has publicUrl/bucket/objectKey, no opaque id; native materializer requires recording.id/recordingId for owner relation'", "sourceField:'validated optional recording.id is the same native registered recording owner; native materializer retains its opaque id, private owner enforces tenant/camera/media policy'" ]
    ]]
  ];
  return edits.map(([file, replacements]) => {
    const bytes = fs.readFileSync(path.join(root, file)), original = bytes.toString('utf8'), eol = original.includes('\r\n') ? '\r\n' : '\n'; let candidate = original;
    for (const [before, after] of replacements) candidate = replace(candidate, before.replaceAll('\n', eol), after.replaceAll('\n', eol));
    return { file, beforeSHA256: sha(bytes), afterSHA256: sha(Buffer.from(candidate)), replacements, original, candidate };
  });
}
function schema(source, filename, ts) {
  const exports = {}, module = { exports }, ordinary = createRequire(filename);
  const load = name => name === './common' ? schema(fs.readFileSync(path.join(root, 'services/api-gateway/src/dto/common.ts'), 'utf8'), path.join(root, 'services/api-gateway/src/dto/common.ts'), ts) : ordinary(name);
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, module, require: load }, { filename, timeout: 3000 }); return module.exports;
}
function check() {
  const rows = candidates(), ts = createRequire(path.join(root, 'package.json'))('typescript');
  for (const row of rows) if (row.file.endsWith('.cjs')) new vm.Script(row.candidate, { filename: row.file }); else assert.equal(ts.transpileModule(row.candidate, { reportDiagnostics: true }).diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error).length, 0);
  for (const name of ['C06-C05-native-role-handoff-20261007.cjs', 'C07-C05-native-crash-attach-20261007.cjs']) new vm.Script(fs.readFileSync(path.join(__dirname, name), 'utf8'), { filename: name });
  const production = rows.find(row => row.file === dto), filename = path.join(root, dto), before = schema(production.original, filename, ts).LprRecognitionIngestSchema, after = schema(production.candidate, filename, ts).LprRecognitionIngestSchema;
  const input = { timestamp: 1_781_222_400_000, camera: { id: 'owned-camera' }, agent: { id: 'owned-agent' }, plate: { text: 'C03KNOWN' }, snapshot: { bucket: 'private-owned', objectKey: 'owned/frame.jpg' }, recording: { id: 'C35-clip-owned', publicUrl: 'https://private.invalid/clip.mp4' } };
  assert.equal(before.parse(input).recording.id, undefined, 'actual old DTO strips opaque id'); assert.equal(after.parse(input).recording.id, input.recording.id, 'actual successor DTO preserves actual owner identity');
  for (const id of ['', '  ', 'https://private.invalid/clip.mp4', 'gs:bucket', 'owned/clip.mp4']) assert.equal(after.safeParse({ ...input, recording: { ...input.recording, id } }).success, false);
  const { id, ...legacy } = input.recording; assert.deepEqual(after.parse({ ...input, recording: legacy }).recording, before.parse({ ...input, recording: legacy }).recording);
  const materializerFile = 'services/lpr/src/domains/lpr-recognition-materializer.service.ts', materializer = fs.readFileSync(path.join(root, materializerFile), 'utf8');
  const ast = ts.createSourceFile(materializerFile, materializer, ts.ScriptTarget.Latest, true), classNode = ast.statements.find(node => ts.isClassDeclaration(node)), methods = classNode.members.filter(node => ['referenceId', 'recordValue', 'nonEmpty'].includes(node.name?.getText(ast))); assert.equal(methods.length, 3);
  const methodsSource = methods.map(node => node.getText(ast).replace(/^private /, '')).join('\n'), ownerCode = ts.transpileModule('class Owner {' + methodsSource + '} module.exports = Owner;', { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, ownerModule = { exports: {} };
  vm.runInNewContext(ownerCode, { module: ownerModule }, { timeout: 1000 }); const owner = new ownerModule.exports(); assert.equal(owner.referenceId(before.parse(input).recording), undefined); assert.equal(owner.referenceId(after.parse(input).recording), input.recording.id);
  assert(materializer.includes('const recordingId = this.referenceId(event.recording) ?? this.nonEmpty(event.recordingId);'));
  const read = fs.readFileSync(path.join(root, 'services/lpr/src/domains/lpr-read.service.ts'), 'utf8'); assert(read.includes('nonEmptyString(row.tenantId) !== tenantId')); assert(read.includes('if (row.id !== payload.id || row.cameraId !== cameraId) return \'restricted\';'));
  const c06 = require('./C06-C05-native-role-handoff-20261007.cjs').selfCheck(), c07 = require('./C07-C05-native-crash-attach-20261007.cjs').selfCheck();
  const maps = ['permissions/P02-native-launch-ready19-20261007.json', 'cross-feature/C01-C02-root-descriptor-actual12-20261006.json', 'cross-feature/C05-root-descriptor-actual03-20261007.json'];
  const newFiles = ['C06-C05-native-role-handoff-20261007.cjs', 'C07-C05-native-crash-attach-20261007.cjs', path.basename(__filename)].map(name => leaf + 'cross-feature/' + name);
  for (const map of maps) { const text = fs.readFileSync(path.join(root, leaf, map), 'utf8'); for (const file of newFiles) assert(!text.includes(file), 'new source must be unshared with held freeze:' + file); }
  assert.equal(production.original.match(/LprMediaPointerSchema/g).length, 2, 'one schema declaration and recording-only consumer');
  return { sourceOnly: true, frozenOriginalsUnchanged: rows.every(row => sha(fs.readFileSync(path.join(root, row.file))) === row.beforeSHA256), exactSourceDeltas: rows.map(({ file, beforeSHA256, afterSHA256, replacements }) => ({ file, beforeSHA256, afterSHA256, replacements })), helperPins: newFiles.map(file => ({ file, sha256: sha(fs.readFileSync(path.join(root, file))) })), realOldDTODropsId: true, realSuccessorDTOPreservesId: true, actualMaterializerMethodsRetainId: true, invalidIdCases: 5, legacyPayloadPreserved: true, recordingOnlyExtension: true, nativeForeignOwnerReadGuardSourceUnchanged: true, foreignMediaReadRuntimeProof: false, newFilesAbsentAll3HeldMaps: true, c06, c07, runtimeOwners: 0, authFlows: 0, DBWrites: 0, acceptance: false };
}
module.exports = { candidates, check };
if (require.main === module) { assert.equal(process.argv[2], '--check'); const result = check(); console.log(JSON.stringify(result)); }

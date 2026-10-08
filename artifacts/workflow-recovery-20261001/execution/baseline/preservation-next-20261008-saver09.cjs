'use strict';
// Incremental closed-chunk saver: verified deferred watermark; unchanged scanner/private/temp-index/CAS mechanics.
// --contract-check is effect-free. Only explicit --save writes Git objects/ref.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto'), assert = require('node:assert/strict'), { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..'), execution = 'artifacts/workflow-recovery-20261001/execution', baseline = execution + '/baseline';
const prior = '2ac1ef96b2d90c98c70cb51a550596d62898fe4d', ref = 'refs/heads/codex/acceptance-evidence-checkpoint-20261005', releaseRef = 'refs/heads/codex/release-v2';
const receiptPath = baseline + '/preservation-delta-checkpoint-1791432511432-receipt.json', receiptSHA = '01ef7da764432b4465112fde2d6a8c02867d0c2834cf0767d5c4a98231e2ffcf';
const historicalReceiptPath = baseline + '/preservation-checkpoint-20261006-receipt.json', historicalReceiptSHA = 'e48199cbd749b94f381c0b373b051c2361ce2739b73424c443fa215ba4778a34';
const expectedReleaseSHA = '9a8f130f76190b6001dccdf8dbdd85c64ce23471';
const held = new Set([
  execution + '/dashboard-alerts/DA06-clone-copy-2026-10-05T20-13-21.316Z.json', execution + '/dashboard-alerts/DA06-clone-copy.cjs',
  execution + '/drawing/editor-browser-after.json', execution + '/drawing/editor-browser-full.json', execution + '/drawing/editor-browser-rerun.log', execution + '/drawing/history-pointer-after.json'
]);
const closedRoots = [execution + '/cross-feature-c07-c08-20261008', execution + '/reports-independent-20261007/reports-web-signing-20261008-pair-review-r01'];
const closedCrossPrefix = execution + '/cross-feature/C08-20261008-parent07-';
const exactClosedFiles = new Set(['context/CURRENT_TASK.md', 'context/ACCEPTANCE_LANES.json', baseline + '/preservation-next-20261008-saver09.cjs', receiptPath]);
function withinClosedChunk(file) { return exactClosedFiles.has(file) || file.startsWith(closedCrossPrefix) || closedRoots.some(prefix => file.startsWith(prefix + '/')); }
const reviewedSources = new Map();
const monitorOwned = new Set([execution + '/baseline/side-chat-monitor-20261008.actual.json', execution + '/baseline/side-chat-monitor-20261008.actual.jsonl', execution + '/baseline/audit-runtime-20261008-observer-late01.actual.jsonl', execution + '/baseline/audit-runtime-20261008-observer-late01.start.failed.json', execution + '/baseline/audit-runtime-20261008-observer-late01.start.actual.json', execution + '/baseline/audit-runtime-20261008-observer-late01.start.actual.json.failed.json']);
const skipDirs = new Set(['node_modules', '.git', '.next', '.cache', '.pnpm-store', '.archex', '.tokensave', 'dependency-workspace', 'e2e-db-mongo']);
const allowed = /\.(?:md|json|cjs|mjs|js|ts|tsx|ps1|psm1|yaml|yml|sql|html|css|py|csv|txt|diff|patch|log|xml|png|jpe?g|webp|mp4)$/i;
const sensitive = /\.(?:key|pem|dpapi|pfx|p12|rdb|bson|db|sqlite|zip)$/i, media = /\.(?:png|jpe?g|webp|mp4)$/i;
// Exact four rules and credential exceptions from prepare-git-checkpoint.cjs.
const patterns = [
  ['private_key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]{30,}?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
  ['api_key', /\b(?:AIza[0-9A-Za-z_-]{35}|sk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{30,})\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g],
  ['credential_literal', /(?:access_token|refresh_token|client_secret|password|authorization)["']?\s*[:=]\s*["'](?:Bearer )?([^"'\s]{24,})/gi]
];
const sha = value => crypto.createHash('sha256').update(value).digest('hex'), relative = full => path.relative(root, full).replaceAll('\\', '/');
function eligible(file, size, includePermissions) {
  const parts = file.split('/');
  return (file.startsWith('context/') || file.startsWith(execution + '/') || reviewedSources.has(file)) && !held.has(file) && !monitorOwned.has(file) &&
    (includePermissions || !file.startsWith(execution + '/permissions/')) &&
    !parts.some(part => skipDirs.has(part) || /(?:^|[-_.])worker[-_]state(?:$|[-_.])/i.test(part)) &&
    allowed.test(file) && !sensitive.test(file) && size <= 10 * 1024 * 1024;
}
function findings(file, text) {
  const result = [];
  for (const [rule, regex] of patterns) {
    regex.lastIndex = 0; let match;
    while ((match = regex.exec(text))) {
      if (rule === 'credential_literal' && (/(?:test|mock|fake|dummy|example|placeholder|redact|\$\{)/i.test(match[1]) || /^local-e2e-access-token-[A-Za-z-]+$/.test(match[1]))) continue;
      result.push({ path: file, rule, line: text.slice(0, match.index).split('\n').length }); break;
    }
  }
  return result;
}
function historicalHeld(receipt) { assert.deepEqual(new Set(receipt.scannerHeld.map(row => row.path)), held); }
function assertHeldAbsent(treeRows) { assert.equal(treeRows, '', 'six historical private files must be absent independently of current scanner findings'); }
function contractCheck() {
  assert(withinClosedChunk('context/CURRENT_TASK.md')); assert(withinClosedChunk('context/ACCEPTANCE_LANES.json'));
  for(const file of [execution + '/legal/V05-active.json',execution + '/lpr/P01-active.json',execution + '/reports-independent-20261007/reports-web-signing-20261008-security-review-r01/HANDOFF.json',execution + '/baseline/side-chat-monitor-20261008.actual.json']) assert(!withinClosedChunk(file));
  assert(withinClosedChunk(closedCrossPrefix + 'run01.state.json')); assert(withinClosedChunk(closedRoots[0] + '/parent07-one-preflight.actual.json'));

  historicalHeld({ scannerHeld: [...held].map(path => ({ path })) }); assert.throws(() => historicalHeld({ scannerHeld: [] })); assertHeldAbsent(''); assert.throws(() => assertHeldAbsent('unexpected-private-tree-entry'));
  assert.equal(prior, '2ac1ef96b2d90c98c70cb51a550596d62898fe4d'); assert.equal(expectedReleaseSHA, '9a8f130f76190b6001dccdf8dbdd85c64ce23471');
  for (const file of held) assert(!eligible(file, 1, true)); for (const file of monitorOwned) assert(!eligible(file, 1, true)); assert(!eligible(execution + '/lane/current.worker-state.json', 1, true)); assert(!eligible(execution + '/lane/current_worker_state.log', 1, true));
  for (const file of [execution + '/permissions/P02-active.state.json', execution + '/lane/worker-state/data.json', execution + '/lane/run-worker-state/identity.json', execution + '/lane/identity.dpapi']) assert(!eligible(file, 1, false));
  assert(eligible(execution + '/permissions/P02-closed.json', 1, true));
  assert(eligible('context/CURRENT_TASK.md', 1, false)); assert(!eligible('services/iam/src/domain/iam.service.ts', 1, false));
  for (const file of reviewedSources.keys()) assert(eligible(file, 1, false)); assert.equal(reviewedSources.size, 0);
  for (const file of ['services/alerts/dist/app.service.js', 'services/alerts/src/other.ts', 'services/alerts/package.json']) assert(!eligible(file, 1, true));
  assert(eligible(baseline + '/retained35-sign02-root.log', 1, true));
  assert(!eligible(execution + '/lane/oversized.json', 10 * 1024 * 1024 + 1, false));
  const samples = [['api_key', 'sk-' + 'x'.repeat(32)], ['jwt', 'eyJ' + 'a'.repeat(20) + '.' + 'b'.repeat(25) + '.' + 'c'.repeat(25)], ['credential_literal', 'password="' + 'x'.repeat(25) + '"'], ['private_key', '-----BEGIN ' + 'PRIVATE KEY-----\n' + 'a'.repeat(40) + '\n-----END ' + 'PRIVATE KEY-----']];
  for (const [rule, sample] of samples) assert(findings('memory-only', sample).some(value => value.rule === rule));
  for (const value of ['placeholder-' + 'x'.repeat(25), 'local-e2e-access-token-admin', '${' + 'INHERITED_CREDENTIAL'.repeat(2) + '}']) assert.equal(findings('memory-only', 'password="' + value + '"').length, 0);
  return { contractOnly: true, rules: 4, heldPrivatePaths: held.size, activePermissionsExcludedByDefault: true, closedPermissionsRequireExactRootCustody: true, namespaceAndRuntimeExclusions: true, priorCheckpoint: prior, expectedReleaseSHA, cutoffSource: 'verified-prior-receipt-or-deferred-chunk-watermark', exactReviewedSources: [...reviewedSources.keys()], closedSigningLogSameScannerEligibility: true, historicalHeldCheckedIndependentlyOfZeroNewFindings: true, heldTreeEntryRefusedControl: true, gitCommands: 0, contentScans: 0, owners: 0, authenticationFlows: 0 };
}
function save(args) {
  const arg = name => { const at = args.indexOf(name); assert(at >= 0 && args[at + 1], name); return args[at + 1]; };
  const expectedRelease = arg('--release-sha'); assert.match(expectedRelease, /^[a-f0-9]{40}$/); assert.equal(expectedRelease, expectedReleaseSHA, 'preserve current root integration release, never primary older controller');
  const priorReceiptBytes = fs.readFileSync(path.join(root, receiptPath)); assert.equal(sha(priorReceiptBytes), receiptSHA); const priorReceipt = JSON.parse(priorReceiptBytes), cutoff = priorReceipt.deferredSelectionCutoffMtimeMs ?? fs.statSync(path.join(root, receiptPath)).mtimeMs; assert(Number.isFinite(cutoff) && cutoff > 0);
  assert.equal(priorReceipt.commit, prior); assert.equal(priorReceipt.ref, ref); assert.equal(priorReceipt.scannerHeld.length, 0); const historicalReceiptBytes = fs.readFileSync(path.join(root, historicalReceiptPath)); assert.equal(sha(historicalReceiptBytes), historicalReceiptSHA); historicalHeld(JSON.parse(historicalReceiptBytes));
  // Keep the 128MiB scan bound: save closed signing evidence first, retaining the watermark for the rest.
  assert(args.includes('--closed-acceptance-chunks'),'explicit exact closed chunk selection required'); const chunkPrefix = null;
  const alreadyScanned = new Map(priorReceipt.deferredSelectionCutoffMtimeMs ? priorReceipt.selected.map(row => [row.path, row]) : []);
  const includePermissions = args.includes('--include-closed-permissions'); let closedCustody;
  if (includePermissions) {
    const file = path.resolve(root, arg('--closed-custody-path')); assert.equal(relative(file), execution + '/permissions/P02-run08-independent-rootclosure-20261007.actual.json');
    const bytes = fs.readFileSync(file), expected = arg('--closed-custody-sha'); assert.equal(expected, '1ea6b36ef2796639372f14a7cab3f317c76911a27028cef21f09db8989404102'); assert.equal(sha(bytes), expected);
    const closed = JSON.parse(bytes); assert(closed.rootReviewed && closed.authorizedBy === 'root' && closed.physicalResourcesClosedQualified && closed.ownerDataClosureQualified && closed.qualificationBasedOnIndependentCurrentReadbacks && closed.independentReadClientsClosed); assert.deepEqual(closed.processes.remainingOwnedPids, []);
    closedCustody = { path: relative(file), sha256: expected };
  }
  const primaryEnv = { ...process.env }; delete primaryEnv.GIT_INDEX_FILE;
  const git = (args, env = primaryEnv) => execFileSync('git', ['-c', 'core.longpaths=true', '--literal-pathspecs', ...args], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024 }).trim();
  const head = git(['rev-parse', 'HEAD']), primaryIndex = path.resolve(root, git(['rev-parse', '--git-path', 'index'])), indexBefore = sha(fs.readFileSync(primaryIndex));
  assert.equal(indexBefore, '7edde046c5a4907714ecf47ada189d6c2ff9c3033ebbf92f3c3f47c1f3b71024', 'exact ROOT-protected working index required before mutation');
  assert.equal(git(['rev-parse', ref]), prior); assert.equal(git(['rev-parse', releaseRef]), expectedRelease);
  assertHeldAbsent(git(['ls-tree', '-r', '-z', prior, '--', ...held]));
  const remoteBefore=git(['ls-remote','--heads','origin',ref]).split(/\s+/)[0];assert.equal(remoteBefore,prior,'exact checkpoint remote CAS precondition');
  const selected = [], excluded = [], scannerHeld = []; let scannedBytes = 0, selectedBytes = 0;
  function selectFile(full, file, stat) {
      if (!withinClosedChunk(file)) { excluded.push({path:file,reason:'outside exact closed chunk; deferred cutoff retained'}); return; }
      if (stat.mtimeMs <= cutoff) return;
      if (chunkPrefix && !file.startsWith(chunkPrefix)) { excluded.push({ path: file, reason: 'deferred to following bounded checkpoint' }); return; }
      if (!eligible(file, stat.size, includePermissions)) { excluded.push({ path: file, reason: 'existing private/runtime/type/size exclusion' }); return; }
      const priorScan = alreadyScanned.get(file); if (priorScan && stat.size === priorScan.bytes && sha(fs.readFileSync(full)) === priorScan.sha256) return;
      selectedBytes += stat.size; assert(selectedBytes <= 128 * 1024 * 1024, 'bounded changed delta <=128MiB; never scan historical605MiB');
      const bytes = fs.readFileSync(full);
      if (!media.test(file)) { scannedBytes += bytes.length; const rows = findings(file, bytes.toString('utf8')); if (rows.length) { scannerHeld.push(...rows); return; } }
      selected.push({ path: file, bytes: bytes.length, sha256: sha(bytes) });
  }
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(directory, entry.name), file = relative(full);
      if (entry.isDirectory()) { if (!skipDirs.has(entry.name) && !/(?:^|[-_.])worker[-_]state(?:$|[-_.])/i.test(entry.name) && (includePermissions || file !== execution + '/permissions')) walk(full); continue; }
      if (!entry.isFile()) continue;
      selectFile(full, file, fs.statSync(full));
    }
  }
  for (const directory of closedRoots) walk(path.join(root,directory));
  const crossDirectory=path.join(root,execution,'cross-feature'); for(const entry of fs.readdirSync(crossDirectory,{withFileTypes:true})) { if(!entry.isFile()||!entry.name.startsWith('C08-20261008-parent07-')) continue; const full=path.join(crossDirectory,entry.name); selectFile(full,relative(full),fs.statSync(full)); }
  for (const file of exactClosedFiles) { const full=path.join(root,file); assert(fs.existsSync(full),'closed custody file required:'+file); selectFile(full,file,fs.statSync(full)); }
  assert.equal(scannerHeld.length,0,'exact closed chunk scanner must PASS before any Git writes');
  for (const [file, expected] of reviewedSources) { const full = path.join(root, file), stat = fs.statSync(full); assert.equal(sha(fs.readFileSync(full)), expected, 'reviewed source changed before preservation:' + file); assert(stat.mtimeMs > cutoff, 'exact reviewed source must belong to current mtime delta:' + file); selectFile(full, file, stat); assert(selected.some(row => row.path === file && row.sha256 === expected), 'reviewed source must pass same scanner and eligibility:' + file); }
  selected.sort((a, b) => a.path.localeCompare(b.path)); assert(selected.length > 0, 'eligible current delta required');
  const verifyStable = () => { assert.equal(git(['rev-parse', 'HEAD']), head); assert.equal(sha(fs.readFileSync(primaryIndex)), indexBefore); assert.equal(git(['rev-parse', releaseRef]), expectedRelease); for (const row of selected) assert.equal(sha(fs.readFileSync(path.join(root, row.path))), row.sha256, 'selected file changed during preservation:' + row.path); };
  const index = path.join(os.tmpdir(), 'veyviz-preservation-delta-' + crypto.randomUUID() + '.idx'), pathsFile = index + '.paths.nul', env = { ...primaryEnv, GIT_INDEX_FILE: index };
  try {
    verifyStable(); fs.writeFileSync(pathsFile, selected.map(row => row.path).join('\0') + '\0', { flag: 'wx' });
    git(['read-tree', prior], env); git(['add', '-f', '--pathspec-from-file=' + pathsFile, '--pathspec-file-nul'], env); verifyStable();
    const actualDelta = git(['diff', '--cached', '--name-only', '-z', prior], env).split('\0').filter(Boolean); assert(actualDelta.length > 0, 'no new checkpoint for identical tree');
    assert(actualDelta.every(file => selected.some(row => row.path === file)), 'staged delta restricted to individually scanned selected paths');
    const tree = git(['write-tree'], env); assertHeldAbsent(git(['ls-tree', '-r', '-z', tree, '--', ...held])); const commit = git(['commit-tree', tree, '-p', prior, '-m', 'checkpoint: preserve scanned incremental workflow source and evidence'], env);
    verifyStable(); git(['update-ref', ref, commit, prior], env); verifyStable(); assert.equal(git(['rev-parse', ref]), commit);
    const receipt = { kind: 'incremental-secret-scanned-preservation-checkpoint', commit, ref, previousCheckpoint: prior, parentIsPriorCheckpointOnly: true, primaryHead: { before: head, after: git(['rev-parse', 'HEAD']), unchanged: true }, primaryIndexBeforeSHA256: indexBefore, primaryIndexAfterSHA256: sha(fs.readFileSync(primaryIndex)), headAndPrimaryIndexUnchanged: true, integrationRelease: { ref: releaseRef, before: expectedRelease, after: git(['rev-parse', releaseRef]), unchanged: true }, historicalHeldReceipt: { path: historicalReceiptPath, sha256: historicalReceiptSHA }, sixHistoricalHeldAbsentFromPriorAndNewTrees: true, priorReceipt: { path: receiptPath, sha256: receiptSHA, mtime: fs.statSync(path.join(root, receiptPath)).mtime.toISOString(), exactMtimeMs: cutoff }, scope: ['context/**', execution + '/**', ...reviewedSources.keys()], exactReviewedSources: [...reviewedSources.keys()], closedSigningLogSameScannerEligibility: true, permissionsIncluded: includePermissions, closedCustody, runtimeWorkerStateAlwaysExcluded: true, sixHistoricalPrivateContentsRead: 0, historicalContentsRescanned: false, selectedPaths: selected.length, actualDeltaPaths: actualDelta.length, scannedBytes, selectedBytes, selected, actualDelta, scannerHeld, excluded, deletedPathsNotApplied: true, pushed: false };
    receipt.priorReceipt.exactMtimeMs = fs.statSync(path.join(root, receiptPath)).mtimeMs;
    receipt.selectionCutoffMtimeMs = cutoff;
    receipt.scope=[...closedRoots.map(x=>x+'/**'),closedCrossPrefix+'*',...exactClosedFiles];receipt.closedChunkSelection=true;receipt.deferredSelectionCutoffMtimeMs=cutoff;receipt.activeOrNewerFilesRemainEligible=true;receipt.excludedActiveScopes=['V05','P01','runtime','reports-web-signing-20261008-security-review-r01',...monitorOwned];receipt.enumerationRestrictedToClosedRoots=true;receipt.remoteBefore=remoteBefore;
    const file = path.join(root, baseline, 'preservation-delta-checkpoint-' + Date.now() + '-receipt.json'); fs.writeFileSync(file, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    verifyStable();git(['push','--porcelain','--force-with-lease='+ref+':'+prior,'origin',commit+':'+ref],env);const remoteAfter=git(['ls-remote','--heads','origin',ref]).split(/\s+/)[0];assert.equal(remoteAfter,commit,'exact checkpoint remote after push');verifyStable();assert.equal(git(['rev-parse',ref]),commit);receipt.pushed=true;receipt.remoteAfter=remoteAfter;receipt.remoteExact=true;receipt.normalPushHooksNotBypassed=true;fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\n');
    return { commit, ref, receipt: { path: relative(file), sha256: sha(fs.readFileSync(file)) }, actualDeltaPaths: actualDelta.length, scannedBytes, selectedBytes, heldNewFindings: scannerHeld.length, headAndPrimaryIndexUnchanged: true, releaseUnchanged: true, deferredSelectionCutoffMtimeMs:cutoff, remoteExact:true, pushed: true };
  } finally { for (const file of [pathsFile, index, index + '.lock']) if (fs.existsSync(file)) fs.unlinkSync(file); }
}
module.exports = { contractCheck, save };
if (require.main === module) { try { assert(process.argv.includes('--contract-check') || process.argv.includes('--save'), 'explicit --contract-check or root --save required'); console.log(JSON.stringify(process.argv.includes('--save') ? save(process.argv.slice(2)) : contractCheck())); } catch (error) { console.error(JSON.stringify({ name: error.name, message: String(error.message).slice(0, 500) })); process.exitCode = 1; } }

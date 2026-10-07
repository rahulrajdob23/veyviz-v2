'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const base = __dirname;
const load = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const sha = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const corePath = 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/signing-validator-native-20261006.cjs';
if (sha(corePath) !== '4780b30f7accb7da1389fe1ea9aa8d338998c152b29b957591cb671cd3025f91') throw Error('canonical_core_changed');
const core = require(corePath), c = load(path.join(base, 'full38-admission-after-history-fix-20261007-continuation-DRAFT.json'));
const summary = load(path.join(base, 'policy-audit-v2-signing-20261007-terminal-summary.json'));
for (const p of [summary.nativeSigningBuild, summary.nativeOriginBuild, summary.capturedRequest, summary.componentProof]) if (sha(p.path) !== p.sha256) throw Error('audit_native_custody_changed');
const request = load(summary.capturedRequest.path), build = load(summary.nativeSigningBuild.path), origin = load(summary.nativeOriginBuild.path);
const result = { kind: 'deterministic-canonical-helper-source-gates', authenticatedAdmissionRun: false, remoteCalls: 0, cloudSubmissions: 0, rootReviewed: c.rootReviewed, submissionReady: c.submissionReady, submissionBudget: c.submissionBudget, originalInventory: null, auditOrigin: null, auditBindings: null, canonicalCore: { path: corePath, sha256: sha(corePath) } };
let config;
try { config = core.inventory(c); result.originalInventory = { passed: true, originalRecords: c.effectiveRecords.length, originalJobs: c.jobs.length }; } catch (e) { result.originalInventory = { passed: false, blocker: e.message }; }
try { core.origin(c, c.effectiveRecords.find(r => r.key === 'policy-audit-service'), origin); result.auditOrigin = { passed: true, id: origin.id, connectedRepositoryRevision: origin.source.connectedRepository.revision, sourceProvenanceEmpty: Object.keys(origin.sourceProvenance).length === 0 }; } catch (e) { result.auditOrigin = { passed: false, blocker: e.message }; }
try { core.bindings(c, request.job, build, config.current); result.auditBindings = { passed: true }; } catch (e) { result.auditBindings = { passed: false, blocker: e.message, selectedRunId: c.runId, actualEvidencePrefix: build.substitutions._EVIDENCE_PREFIX, exactSelectedRecordCanonicalMatch: core.canonical(request.job.record) === core.canonical(c.effectiveRecords.find(r => r.key === 'policy-audit-service')), actualSignerBuildId: build.id, originalJobForKey: c.jobs.find(j => j.key === 'policy-audit-service').id }; }
fs.writeFileSync(path.join(base, 'full38-admission-after-history-fix-20261007-source-gates.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));

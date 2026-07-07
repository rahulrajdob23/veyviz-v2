import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeNativeLprCutoverSourceProof } from './native-lpr-cutover-source-proof.mjs';

test('native LPR cutover source proof closes routing, rollback, backfill, parity, tenant, report, and ledger gates', () => {
  const proof = analyzeNativeLprCutoverSourceProof();

  assert.equal(proof.status, 'source_verified');
  assert.equal(proof.environment.approvedProjectOnly, true);
  assert.equal(proof.environment.disallowedProjectReferencedInOwnedFiles, false);
  assert.equal(proof.gateway.flagTrueRoutesToNative, true);
  assert.equal(proof.gateway.flagFalseRoutesToAnalyticsCompatibility, true);
  assert.equal(proof.gateway.publicApiLprRoutesStable, true);
  assert.equal(proof.helm.productionAuthorityEnabled, true);
  assert.equal(proof.helm.rollbackFallbackDisabled, true);
  assert.equal(proof.nativeLpr.recognitionIngestNative, true);
  assert.equal(proof.nativeLpr.visitSessionsNative, true);
  assert.equal(proof.nativeLpr.vehiclePoliciesNative, true);
  assert.equal(proof.nativeLpr.purposesNative, true);
  assert.equal(proof.nativeLpr.visitorLogsNative, true);
  assert.equal(proof.nativeLpr.visitDecisionsNative, true);
  assert.equal(proof.nativeLpr.authorityFlagsNative, true);
  assert.equal(proof.nativeLpr.lprAlertsNative, true);
  assert.equal(proof.nativeLpr.authorizedOnceDoesNotMutatePolicy, true);
  assert.equal(proof.nativeLpr.deniedEntryDoesNotMutatePolicy, true);
  assert.equal(proof.backfill.dryRunGuardPresent, true);
  assert.equal(proof.backfill.parityCountInputsPresent, true);
  assert.equal(proof.tenantIsolation.nativeFiltersTenantScoped, true);
  assert.equal(proof.ledger.nativeLprToLedgerDurableOutbox, true);
  assert.equal(proof.reports.lprFactsForReportsExportsPresent, true);
  assert.equal(proof.runtimeMutation.performed, false);
});

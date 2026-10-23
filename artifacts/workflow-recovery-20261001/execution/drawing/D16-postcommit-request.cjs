'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const fields = ['schemaVersion', 'frame', 'entranceLines', 'perimeterPolygons', 'ignoreRegions', 'detectionGate', 'drawingRuleSet', 'validationErrors'];
const wireKeys = [...fields, 'expectedDraftUpdatedAt'].sort();
const expectedTaxonomyKeys = ['basic-owned-type', 'basic-replacement-type'];

module.exports = function buildReconstructedRequest({ root, receipt, draft }) {
  const ownerSaves = receipt.ownerSaves;
  assert.equal(ownerSaves?.length, 3, 'retained_D15_tail_and_two_D16_owner_commits');
  assert.equal(ownerSaves[0].audit.updatedAt, '2026-10-03T16:30:29.984Z', 'D15_tail_owner_ack');
  assert.equal(ownerSaves[1].audit.updatedAt, '2026-10-03T16:30:30.824Z', 'D16_precommit_retry_owner_ack');
  assert.equal(ownerSaves[2].audit.updatedAt, '2026-10-03T16:30:31.517Z', 'D16_postcommit_owner_ack');
  assert.equal(draft.audit?.updatedAt, ownerSaves[2].audit.updatedAt, 'cold_draft_matches_postcommit_ack');
  const expectedDraftUpdatedAt = ownerSaves[1].audit.updatedAt;
  assert.notEqual(expectedDraftUpdatedAt, draft.audit.updatedAt, 'stale_expected_token_is_distinct');

  const content = Object.fromEntries(fields.map(key => [key, draft[key]]));
  const { CameraCalibrationDraftInputSchema } = require(path.join(root, 'libs/shared/dist/domain/camera-calibration.js'));
  const body = CameraCalibrationDraftInputSchema.parse({ ...content, expectedDraftUpdatedAt });
  assert.deepEqual(Object.keys(body).sort(), wireKeys, 'shared_schema_has_all_nine_recorded_request_fields');
  const normalized = Object.fromEntries(fields.map(key => [key, body[key]]));
  assert.deepEqual(normalized, content, 'normalized_payload_matches_all_eight_persisted_fields');

  const taxonomyKeys = [...new Set([
    ...(body.entranceLines ?? []).map(row => row.rule?.alertTypeKey),
    ...(body.perimeterPolygons ?? []).map(row => row.rule?.alertTypeKey),
    ...(body.drawingRuleSet?.rules ?? []).map(row => row.alertTypeKey),
  ].filter(key => typeof key === 'string' && key.length > 0))].sort();
  assert.deepEqual(taxonomyKeys, expectedTaxonomyKeys, 'frozen_two_mapped_taxonomy_keys');
  return {
    body,
    normalized,
    fields,
    wireKeys,
    taxonomyKeys,
    expectedDraftUpdatedAt,
    provenance: 'reconstructed normalized owner-content from actual committed owner draft and immediately previous successful owner audit; immutable receipt lacks original wire body',
    originalWireBodyCaptured: false,
  };
};

if (require.main === module) {
  const fs = require('node:fs');
  const crypto = require('node:crypto');
  const root = path.resolve(__dirname, '../../../..');
  const receiptPath = path.join(__dirname, 'D15-D16-resumed-2026-10-03T16-30-24.670Z-8075725e-8e04-4187-bcdb-8f95ece22b76.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const built = module.exports({ root, receipt, draft: receipt.failureColdState.nativeDraft });
  const source = fs.readFileSync(path.join(root, 'services/topology/src/services/camera-calibrations.service.ts'));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'), '6fec3a1a028d9e27ef0e2fe6312dad97e0a59f8b0d7d7af88732ce1669eed1ec', 'canonical_D16_owner_fix_source');
  console.log(JSON.stringify({ status: 'preflight_pass', originalWireBodyCaptured: built.originalWireBodyCaptured, provenance: built.provenance, fields: built.wireKeys, expectedDraftUpdatedAt: built.expectedDraftUpdatedAt, taxonomyKeys: built.taxonomyKeys }));
}

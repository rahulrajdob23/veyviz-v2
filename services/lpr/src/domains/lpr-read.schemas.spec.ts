import { model } from 'mongoose';
import { createLprLnprEventSchema, createLprLooseSchema, LPR_POLICY_EVALUATION_INDEX } from './lpr-read.schemas';

describe('Native LNPR first-commit policy evidence schema', () => {
  const Event = model('LprPolicyEvidenceSchemaCheck', createLprLnprEventSchema());
  const evidence = { schemaVersion: 1, basis: 'current_policy_at_first_recognition_commit',
    scopeBasis: 'topology_at_first_processing', evaluatedAt: '2026-10-03T00:00:00.000Z', inputDigest: 'a'.repeat(64),
    outcome: 'matched', policyStatus: 'monitor', policyId: 'private-policy',
    alertOnDetection: true, automateGateAccess: false, restrictEntry: false };

  it('declares only a versioned partial unique recognition identity constraint', () => {
    expect(createLprLnprEventSchema().indexes()).toEqual(expect.arrayContaining([
      [{ tenantId: 1, sourceEventId: 1 }, expect.objectContaining({ name: LPR_POLICY_EVALUATION_INDEX,
        unique: true, partialFilterExpression: { 'policyEvaluation.schemaVersion': 1 } })],
    ]));
    expect(createLprLooseSchema().indexes()).toEqual([]);
  });

  it('keeps legacy recognition bytes compatible without adding an evaluation', () => {
    const event = new Event({ tenantId: 'tenant-a', sourceEventId: 'legacy', ts: 100, plateText: 'PRIVATE' });
    expect(event.validateSync()).toBeUndefined();
    expect(event.toObject()).not.toHaveProperty('policyEvaluation');
  });

  it('validates the retained server snapshot and rejects extra or invalid evidence fields', () => {
    expect(new Event({ policyEvaluation: evidence }).validateSync()).toBeUndefined();
    for (const invalid of [{ ...evidence, schemaVersion: 2 }, { ...evidence, evaluatedAt: 'invalid' },
      { ...evidence, inputDigest: 'short' }, { ...evidence, basis: 'device_claim' },
      { ...evidence, policyStatus: 'physical_gate_open' }, { ...evidence, devicePolicy: 'untrusted' }]) {
      expect(new Event({ policyEvaluation: invalid }).validateSync()).toBeDefined();
    }
  });
});

import { Schema } from 'mongoose';

export const LNPR_EVENT_MODEL = 'LprLnprEvent';
export const LPR_VISIT_SESSION_MODEL = 'LprVisitSession';
export const LPR_VEHICLE_POLICY_MODEL = 'LprVehiclePolicy';
export const LPR_PURPOSE_MODEL = 'LprPurpose';

export function createLprLooseSchema() {
  return new Schema({}, { strict: false, versionKey: false });
}

export const LPR_POLICY_EVALUATION_INDEX = 'lpr_lnpr_first_policy_evaluation_v1';
export const LprPolicyEvaluationSchema = new Schema({
  schemaVersion: { type: Number, required: true, enum: [1] },
  basis: { type: String, required: true, enum: ['current_policy_at_first_recognition_commit'] },
  scopeBasis: { type: String, required: true, enum: ['topology_at_first_processing'] },
  evaluatedAt: { type: String, required: true, validate: (value: string) =>
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value },
  inputDigest: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  outcome: { type: String, required: true, enum: ['matched', 'no_match'] },
  policyStatus: { type: String, required: true, enum: ['log_only', 'monitor', 'restrict', 'auto_allow', 'unconfigured'] },
  policyId: { type: String },
  alertOnDetection: { type: Boolean, required: true },
  automateGateAccess: { type: Boolean, required: true },
  restrictEntry: { type: Boolean, required: true },
  alertTypeKey: { type: String },
  severity: { type: String },
  policyNotes: { type: String },
  policyExpiresAt: { type: Number, validate: Number.isFinite },
}, { _id: false, strict: 'throw', versionKey: false });

export function createLprLnprEventSchema() {
  const schema = createLprLooseSchema();
  schema.add({ policyEvaluation: { type: LprPolicyEvaluationSchema } });
  schema.index({ tenantId: 1, sourceEventId: 1 }, {
    name: LPR_POLICY_EVALUATION_INDEX, unique: true,
    partialFilterExpression: { 'policyEvaluation.schemaVersion': 1 },
  });
  return schema;
}

import { Schema } from 'mongoose';

export const LNPR_EVENT_MODEL = 'LprLnprEvent';
export const LPR_VISIT_SESSION_MODEL = 'LprVisitSession';
export const LPR_VEHICLE_POLICY_MODEL = 'LprVehiclePolicy';
export const LPR_PURPOSE_MODEL = 'LprPurpose';

export function createLprLooseSchema() {
  return new Schema({}, { strict: false, versionKey: false });
}

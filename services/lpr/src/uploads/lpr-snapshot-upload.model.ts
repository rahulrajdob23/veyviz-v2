import { Schema } from 'mongoose';

export const LPR_SNAPSHOT_UPLOAD_MODEL = 'LprSnapshotUpload';
export const LprSnapshotUploadSchema = new Schema({
  id: { type: String, required: true },
  tenantId: { type: String, required: true },
  principalId: { type: String, required: true },
  requestId: { type: String, required: true },
  requestDigest: { type: String, required: true },
  recognitionId: { type: String, required: true },
  cameraId: { type: String, required: true },
  object: { type: Object, required: true },
  input: { type: Object, required: true },
  state: { type: String, required: true, enum: ['reserved', 'settled', 'expired', 'orphaned', 'reconciled'] },
  receipt: { type: Object },
  pendingReceipt: { type: Object },
  associationExpiresAt: { type: Number },
  createdAt: { type: Number, required: true },
  expiresAt: { type: Number, required: true },
  nextCleanupAt: { type: Number, required: true },
  signingAttempts: { type: Number, required: true, default: 0 },
}, { collection: 'lpr_snapshot_uploads', strict: 'throw', versionKey: false });
LprSnapshotUploadSchema.index({ tenantId: 1, principalId: 1, requestId: 1 }, { unique: true, name: 'lpr_snapshot_request_v1' });
LprSnapshotUploadSchema.index({ tenantId: 1, 'object.bucketName': 1, 'object.objectKey': 1 }, { unique: true, name: 'lpr_snapshot_object_v1' });
LprSnapshotUploadSchema.index({ tenantId: 1, recognitionId: 1 }, { unique: true, name: 'lpr_snapshot_recognition_v1',
  partialFilterExpression: { state: { $in: ['reserved', 'settled'] } } });
LprSnapshotUploadSchema.index({ state: 1, nextCleanupAt: 1 }, { name: 'lpr_snapshot_cleanup_v1' });

export const LPR_SNAPSHOT_ADMISSION_MODEL = 'LprSnapshotAdmission';
export const LprSnapshotAdmissionSchema = new Schema({
  tenantId: { type: String, required: true },
  principalId: { type: String, required: true },
  grantIds: { type: [String], required: true, default: [] },
}, { collection: 'lpr_snapshot_admissions', strict: 'throw', versionKey: false });
LprSnapshotAdmissionSchema.index({ tenantId: 1, principalId: 1 }, { unique: true, name: 'lpr_snapshot_admission_v1' });

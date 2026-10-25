import { z } from 'zod';

export const REPORT_CAMERA_STATUS_PATH = '/api/internal/reports/camera-status';
const segment = z.string().trim().min(1).max(200).refine(value => !/[\\/]/.test(value) && value !== '.' && value !== '..');
export const ReportCameraStatusRequestSchema = z.object({
  tenantId: segment,
  siteId: segment,
}).strict();
export const ReportCameraStatusResponseSchema = ReportCameraStatusRequestSchema.extend({
  capturedAt: z.string().datetime(),
  cameras: z.array(z.object({
    id: segment,
    status: z.enum(['online', 'offline', 'error', 'unknown']),
  }).strict()).max(1000).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, 'Camera IDs must be unique'),
}).strict();

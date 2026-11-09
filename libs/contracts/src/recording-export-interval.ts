import { z } from 'zod';

export const RECORDING_EXPORT_MAX_INTERVAL_MS = 15 * 60_000;
const epoch = z.number().int().nonnegative().max(8.64e15);
export const RecordingExportCaptureSchema = z.object({ from: epoch, to: epoch }).strict()
  .refine(value => value.to > value.from, 'capture interval must have positive duration');
export const RecordingExportSelectedIntervalSchema = z.object({ from: epoch, to: epoch }).strict()
  .refine(value => value.to > value.from && value.to - value.from <= RECORDING_EXPORT_MAX_INTERVAL_MS,
    'selected export interval must be positive and at most 15 minutes');
export type RecordingExportSelectedInterval = z.infer<typeof RecordingExportSelectedIntervalSchema>;
export const RecordingExportFrameBoundsSchema = z.object({ from: epoch, to: epoch }).strict()
  .refine(value => value.to >= value.from, 'frame timestamps must be ordered');
export const RecordingExportIntervalResultSchema = z.object({
  selectedInterval: RecordingExportSelectedIntervalSchema,
  actualFrameBounds: RecordingExportFrameBoundsSchema,
  durationMs: z.number().positive().max(RECORDING_EXPORT_MAX_INTERVAL_MS + 100),
  precision: z.literal('decoded_frame_timestamps'),
}).strict().refine(value => value.actualFrameBounds.from >= value.selectedInterval.from && value.actualFrameBounds.to < value.selectedInterval.to,
  'actual decoded frames must remain within the requested UTC interval');

export function assertRecordingExportInterval(selected: RecordingExportSelectedInterval, capture: { from: number; to: number }) {
  RecordingExportSelectedIntervalSchema.parse(selected);
  RecordingExportCaptureSchema.parse(capture);
  if (selected.from < capture.from || selected.to > capture.to) throw new Error('Selected export interval is outside capture');
}

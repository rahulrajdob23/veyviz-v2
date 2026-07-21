import { traceMobileLiveLifecycle, type MobileLiveTraceRecord } from '../mobileLiveLifecycleTrace';

export const MOBILE_LIVE_EVENTS = [
  'activity_on_pause',
  'activity_on_resume',
  'appstate_background',
  'appstate_active',
  'live_shutdown_started',
  'live_shutdown_completed',
  'visible_camera_set_computed',
  'stream_descriptor_requested',
  'stream_descriptor_received',
  'whep_started',
  'whep_answer_received',
  'remote_track_received',
  'first_frame_rendered',
  'preview_stopped',
  'recovery_started',
  'recovery_succeeded',
  'recovery_failed',
] as const;

export type MobileLiveEvent = (typeof MOBILE_LIVE_EVENTS)[number];
export type MobileLiveSurface = 'dashboard' | 'live_grid' | 'fullscreen';

export type MobileLiveEventContext = Readonly<{
  lifecycleGeneration: number;
  cameraResourceId?: string;
  cameraId?: string;
  agentId?: string;
  surface?: MobileLiveSurface;
  attemptId?: string;
  reason?: string;
}>;

/** Emits only the fixed redacted Live vocabulary and safe identity fields. */
export function traceMobileLiveEvent(
  event: MobileLiveEvent,
  context: MobileLiveEventContext,
): MobileLiveTraceRecord {
  return traceMobileLiveLifecycle(event, {
    lifecycleGeneration: context.lifecycleGeneration,
    canonicalCameraResourceId: context.cameraResourceId,
    shortCameraId: context.cameraId,
    agentId: context.agentId,
    surface: context.surface,
    attemptId: context.attemptId,
    reason: context.reason,
  });
}

import type { AlertCategory } from '@veyviz/shared';

export type NamedReference = {
  id?: string;
  name?: string;
};

export type RequiredReference = {
  id: string;
  name?: string;
};

export type MediaObject = {
  bucket: string;
  objectKey: string;
  publicUrl?: string;
  sizeBytes?: number;
  durationSeconds?: number;
};

export type RecordingIngestInput = {
  recordingId: string;
  camera: RequiredReference;
  floor: RequiredReference;
  zone: RequiredReference;
  time: {
    start: number;
    end: number;
  };
  media: MediaObject;
  metadata?: Record<string, unknown>;
};

export type AlertIngestInput = {
  alertId: string;
  type: string;
  severity?: 'low' | 'medium' | 'high' | 'critical';
  category?: AlertCategory;
  timestamp: number;
  camera: RequiredReference;
  floor: RequiredReference;
  zone: RequiredReference;
  snapshot: MediaObject;
  alertRecording?: MediaObject;
  watchlistPerson?: NamedReference;
  metadata?: Record<string, unknown>;
};

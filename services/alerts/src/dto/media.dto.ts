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

export type { AlertIngestBody as AlertIngestInput } from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';

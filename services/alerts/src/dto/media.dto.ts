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
  // The gateway validates external ingest with `category: z.string().optional()`,
  // so any word can arrive here. Alerts only files it verbatim as
  // `payload.aiReportedCategory` and never branches on it — narrowing this to the
  // two-value taxonomy would claim a guarantee the wire does not give.
  category?: string;
  timestamp: number;
  camera: RequiredReference;
  floor: RequiredReference;
  zone: RequiredReference;
  snapshot: MediaObject;
  alertRecording?: MediaObject;
  watchlistPerson?: NamedReference;
  metadata?: Record<string, unknown>;
};

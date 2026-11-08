// ... existing code ...
### 7.2 Custom Date & Time Window Query Contract (`GET /v1/recordings`)

```typescript
export interface ListRecordingsQueryDto {
  tenantId: string;
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  cameraId?: string;

  /**
   * Custom Date & Time Range (ISO-8601 UTC)
   * Supports arbitrary operator windows (e.g. "2026-11-05T22:15:00Z" to "2026-11-06T04:30:00Z")
   */
  fromIso: string;
  toIso: string;

  recordingType?: 'ALL' | 'CONTINUOUS' | 'AI_EVENT_CLIP';
  onlyWithAlerts?: boolean;
  cursor?: string;
  limit?: number; // Default 50, virtualized in UI
}
```

---

## 8. Backend-Only Pluggable Storage Driver (Local HDD/SSD, NAS, NVR, Cloud)

Per UX guidelines, **storage backend details are completely hidden from the operator UI**. Operators only interact with **Cameras, Continuous Streams, and AI Event Clips**.

On the backend, `recordings-service` implements a storage-agnostic `RecordingStorageDriver` strategy pattern so Veyviz can run on a standalone machine writing directly to an attached **Local HDD/SSD/NVMe disk**, a local network **NAS**, an **NVR**, or any **Cloud Object Store (S3/GCS/Backblaze)** via environment configuration:

```typescript
export type StorageBackendKind =
  | 'LOCAL_DISK'      // Attached HDD/SSD/NVMe filesystem path (e.g., /mnt/veyviz-ssd/recordings)
  | 'NETWORK_NAS'     // Mounted NFS / SMB volume
  | 'NVR_RTSP_BRIDGE' // Hikvision / CP Plus / ONVIF NVR playback stream
  | 'CLOUD_S3_COMPAT' // AWS S3, Backblaze B2, MinIO, Wasabi
  | 'CLOUD_GCS';      // Google Cloud Storage

export interface RecordingStorageDriver {
  readonly kind: StorageBackendKind;

  /**
   * Returns an HTTP byte-range or HLS stream URL consumed transparently by the web player.
   */
  createPlaybackStream(recordingId: string, rangeHeader?: string): Promise<{
    streamUrl: string;
    contentType: 'video/mp4' | 'application/vnd.apple.mpegurl';
  }>;

  /**
   * Writes either a continuous segment or an extracted AI event clip to the configured medium.
   */
  writeRecordingStream(
    input: NodeJS.ReadableStream,
    metadata: {
      tenantId: string;
      siteId: string;
      floorId: string;
      zoneId: string;
      cameraId: string;
      recordingType: 'CONTINUOUS' | 'AI_EVENT_CLIP';
      startTimeIso: string;
    }
  ): Promise<{ internalStorageRef: string; sizeBytes: number }>;

  deleteRecording(internalStorageRef: string): Promise<void>;
}
```
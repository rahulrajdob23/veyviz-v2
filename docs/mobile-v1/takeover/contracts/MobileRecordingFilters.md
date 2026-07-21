# MobileRecordingFilters

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export interface MobileRecordingFilters {
  cameraResourceId?: string;
  siteId?: string;
  from?: string; // ISO datetime
  to?: string;
  recordingId?: string;
  page: number;
  limit: number;
  order: 'asc' | 'desc';
}
```

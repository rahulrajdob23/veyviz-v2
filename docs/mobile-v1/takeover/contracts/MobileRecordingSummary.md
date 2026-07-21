# MobileRecordingSummary

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type {
  MobileIdentity,
  MobileDisplayLocation,
  MobileFreshness,
  MobileAvailability,
} from './common';

export interface MobileRecordingSummary {
  recordingId: string;
  camera: MobileIdentity;
  location: MobileDisplayLocation;
  startedAt: string; // ISO datetime
  endedAt?: string;
  availability: MobileAvailability;
  freshness: MobileFreshness;
  thumbnailPath?: string; // starts with /api/mobile/v1/
}
```

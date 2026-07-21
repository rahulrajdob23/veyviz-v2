# MobileRecordingDetail

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileRecordingSummary } from './MobileRecordingSummary';
import type { MobileRecordingRelationship } from './MobileRecordingRelationship';

export interface MobileRecordingDetail extends MobileRecordingSummary {
  clipPath?: string; // starts with /api/mobile/v1/
  relationship: MobileRecordingRelationship;
  playbackCapability: boolean;
  exportCapability: boolean;
}
```

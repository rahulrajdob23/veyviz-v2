# MobileAlertEvidence

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileAvailability, MobileCompleteness, MobileFreshness } from './common';

export interface MobileAlertEvidence {
  availability:
    | 'no_evidence'
    | 'loading'
    | 'unavailable'
    | 'denied'
    | 'expired'
    | 'wrong_tenant'
    | 'available';
  hasStill: boolean;
  hasClip: boolean;
  previewPath?: string; // starts with /api/mobile/v1/
  clipPath?: string; // starts with /api/mobile/v1/
  downloadCapability: boolean;
  shareCapability: boolean;
  completeness: MobileCompleteness;
  freshness: MobileFreshness;
  reasonCode?: string;
}
```

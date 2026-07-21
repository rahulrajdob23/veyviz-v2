# MobileAlertListItem

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileIdentity, MobileDisplayLocation } from './common';
import type { MobileAlertEvidence } from './MobileAlertEvidence';
import type { MobileWatchlistDecision } from './MobileWatchlistDecision';

export interface MobileAlertListItem {
  alertId: string;
  camera: MobileIdentity;
  location: MobileDisplayLocation;
  title: string;
  severity: 'low' | 'medium' | 'high' | 'critical'; // no info severity
  status: 'open' | 'acknowledged' | 'resolved';
  category: string;
  occurredAt: string; // ISO datetime
  evidence: MobileAlertEvidence;
  watchlistDecision?: MobileWatchlistDecision;
}
```

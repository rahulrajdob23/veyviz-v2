# MobileWatchlistActivity

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileFreshness } from './common';

export interface MobileWatchlistActivity {
  personMatchCount: number;
  vehicleMatchCount: number;
  lastMatchAt?: string; // ISO datetime
  freshness: MobileFreshness;
}
```

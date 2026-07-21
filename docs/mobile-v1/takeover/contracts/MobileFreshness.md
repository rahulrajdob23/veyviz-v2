# MobileFreshness

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileCompleteness } from './common';

export interface MobileFreshness {
  generatedAt: string; // ISO datetime
  validUntil?: string;
  staleAfter?: string;
  completeness: MobileCompleteness;
}
```

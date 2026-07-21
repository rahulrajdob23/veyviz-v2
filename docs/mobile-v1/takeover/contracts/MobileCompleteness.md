# MobileCompleteness

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileCompleteness as CompletenessState } from './common';

export interface MobileCompleteness {
  sectionId: string;
  completeness: CompletenessState;
  reasonCode?: string;
  totalExpected?: number;
  totalReceived?: number;
}
```

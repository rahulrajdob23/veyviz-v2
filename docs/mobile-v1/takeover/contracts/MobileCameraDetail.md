# MobileCameraDetail

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileIdentity, MobileDisplayLocation, MobileFreshness } from './common';
import type { MobileCapabilities } from './MobileCapabilities';
import type { MobileCameraState } from './MobileCameraSummary';

export interface MobileCameraDetail {
  identity: MobileIdentity;
  location: MobileDisplayLocation;
  state: MobileCameraState;
  capabilities: MobileCapabilities;
  freshness: MobileFreshness;
  recentAlertIds: string[]; // max 20
}
```

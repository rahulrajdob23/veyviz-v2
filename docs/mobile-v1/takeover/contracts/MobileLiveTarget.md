# MobileLiveTarget

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type {
  MobileIdentity,
  MobileDisplayLocation,
  MobileFreshness,
  MobileAvailability,
} from './common';
import type { MobileCapabilities } from './MobileCapabilities';

export interface MobileLiveTarget {
  identity: MobileIdentity;
  location: MobileDisplayLocation;
  availability: MobileAvailability;
  capabilities: MobileCapabilities;
  freshness: MobileFreshness;
  descriptorExpiresAt?: string; // ISO datetime
  streamQualities: ('sd' | 'hd')[];
  audioCapability: boolean;
  reasonCode?: string;
}
```

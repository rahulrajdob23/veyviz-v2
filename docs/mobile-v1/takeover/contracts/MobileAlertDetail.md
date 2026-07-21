# MobileAlertDetail

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileAlertListItem } from './MobileAlertListItem';
import type { MobileDeliveryStatus } from './MobileDeliveryStatus';

export interface MobileAlertDetail extends MobileAlertListItem {
  description?: string;
  recordingId?: string;
  deliveryRecipients: MobileDeliveryStatus[];
}
```

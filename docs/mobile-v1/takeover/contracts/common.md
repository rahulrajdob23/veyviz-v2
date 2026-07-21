# common DTO types

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export type MobileAvailability =
  | 'available'
  | 'empty'
  | 'partial'
  | 'unavailable'
  | 'unsupported'
  | 'denied'
  | 'stale';

export type MobileCompleteness = 'complete' | 'partial' | 'unavailable';

export interface MobileScope {
  tenantId: string;
  siteId?: string;
}

export interface MobileFreshness {
  generatedAt: string; // ISO datetime
  completeness: MobileCompleteness;
  reasonCode?: string;
}

export interface MobileIdentity {
  resourceId: string;
  cameraId?: string;
  agentId?: string;
  siteId?: string;
  zoneId?: string;
}

export interface MobileDisplayLocation {
  cameraName: string;
  siteName: string;
  floorName?: string;
  zoneName?: string;
}
```

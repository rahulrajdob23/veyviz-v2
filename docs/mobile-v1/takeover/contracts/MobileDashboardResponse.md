# MobileDashboardResponse

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileAvailability, MobileFreshness, MobileScope } from './common';

export interface MobileDashboardSection {
  availability: MobileAvailability;
  total?: number;
  returned: number;
  displayed: number;
  freshness: MobileFreshness;
}

export interface MobileSeverityFacet {
  severity: 'low' | 'medium' | 'high' | 'critical';
  count: number;
}

export interface MobileWatchlistActivitySummary {
  personMatchCount: number;
  vehicleMatchCount: number;
  lastMatchAt?: string; // ISO datetime
  freshness: MobileFreshness;
}

export interface MobileDashboardResponse {
  contractVersion: 'mobile.v1.p0';
  proposedVersion?: 'mobile.v2.p0';
  scope: MobileScope;
  cameras: MobileDashboardSection;
  alerts: MobileDashboardSection;
  recordings: MobileDashboardSection;
  severityFacets: MobileSeverityFacet[];
  watchlistActivity?: MobileWatchlistActivitySummary;
  generatedAt: string; // ISO datetime
  freshness: MobileFreshness;
}
```

# MobileAnalyticsResponse

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type {
  MobileScope,
  MobileFreshness,
  MobileAvailability,
  MobileCompleteness,
} from './common';

export interface MobileAnalyticsMetric {
  key: string;
  value: number | null;
  unit?: string;
}

export interface MobileAnalyticsSection {
  availability: MobileAvailability;
  completeness: MobileCompleteness;
  metrics: MobileAnalyticsMetric[];
  reasonCode?: string;
}

export interface MobileAnalyticsResponse {
  contractVersion: 'mobile.v1.p0';
  scope: MobileScope;
  freshness: MobileFreshness;
  sections: {
    overview: MobileAnalyticsSection;
    alerts: MobileAnalyticsSection;
    cameras: MobileAnalyticsSection;
    occupancy: MobileAnalyticsSection;
    lnpr: MobileAnalyticsSection;
  };
  availableWindows: string[];
  selectedWindow: string;
  generatedAt: string; // ISO datetime
}
```

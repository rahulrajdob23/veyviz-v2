# MobileCapabilities

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export interface MobileCapabilities {
  live: boolean;
  qualitySelection: boolean;
  snapshot: boolean;
  recordings: boolean;
  audio: boolean;
  diagnostics: boolean;
  reboot: boolean;
  push: boolean;
  lprExport: boolean;
  analyticsSections: ('overview' | 'alerts' | 'cameras' | 'occupancy' | 'lnpr')[];
  exports: boolean;
  watchlistAdmin: boolean;
  notifications: boolean;
  pushAvailability: boolean;
}
```

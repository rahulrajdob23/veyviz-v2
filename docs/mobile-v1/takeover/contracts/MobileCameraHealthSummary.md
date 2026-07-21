# MobileCameraHealthSummary

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type { MobileAvailability } from './common';

export interface MobileCameraHealthSummary {
  registrationStatus: 'registered' | 'unregistered' | 'unknown';
  agentConnection: 'connected' | 'disconnected' | 'unknown';
  sourceAvailability: 'available' | 'unavailable' | 'unknown';
  currentPlayback: 'idle' | 'playing' | 'error' | 'recovering' | 'unknown';
  diagnosticsAvailability: MobileAvailability;
  storageHealth: 'healthy' | 'degraded' | 'unavailable';
  firmware?: string;
  notes?: string; // explain that missing diagnostics/storage NEVER implies degraded playback
}
```

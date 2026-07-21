# MobileCameraSummary

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

import type {
  MobileIdentity,
  MobileDisplayLocation,
  MobileFreshness,
  MobileAvailability,
} from './common';
import type { MobileCapabilities } from './MobileCapabilities';

export interface MobileCameraState {
  registration: 'registered' | 'unregistered' | 'unknown';
  agentConnection: 'connected' | 'disconnected' | 'unknown';
  sourceAvailability: 'available' | 'unavailable' | 'unknown';
  playback:
    | 'idle'
    | 'requesting'
    | 'connecting'
    | 'playing'
    | 'recovering'
    | 'paused'
    | 'offline'
    | 'unavailable';
  diagnosticsAvailability: MobileAvailability;
  storageHealth?: 'healthy' | 'degraded' | 'unavailable';
  firmware?: string;
}

export interface MobileCameraSummary {
  identity: MobileIdentity;
  location: MobileDisplayLocation;
  state: MobileCameraState;
  capabilities: MobileCapabilities;
  freshness: MobileFreshness;
}
```

# MobileRecordingRelationship

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export interface MobileRecordingRelationship {
  cameraResourceId: string;
  alertId?: string;
  relation: 'direct' | 'camera_time_window';
}
```

# MobileWatchlistDecision

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export interface MobileWatchlistDecision {
  personId: string;
  personName: string;
  matchScore: number; // 0-1
  thresholdApplied: number; // 0-1
  thresholdSource: 'global' | 'person' | 'override';
  decision: 'accepted' | 'below_threshold' | 'indeterminate';
  matchedAt: string; // ISO datetime
  profileRevision: string;
  matcherVersion?: string;
  currentProfileThreshold?: number;
}
```

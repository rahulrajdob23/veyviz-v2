# MobileProblem

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export interface MobileProblem {
  code: string; // stable machine error code
  message: string; // customer-safe readable description
  detail?: string; // debugging context
  retryable: boolean;
  severity: 'info' | 'warning' | 'error' | 'critical';
}
```

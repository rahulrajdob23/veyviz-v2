# MobileDeliveryStatus

```typescript
/** Design-only P0 DTO proposal — Checkback 1 — not for production import */

export interface MobileDeliveryStatus {
  deliveryId: string;
  channel: 'whatsapp' | 'email'; // no Twilio/AiSensy customer exposure
  recipientLabel: string;
  maskedDestination: string;
  state:
    | 'test_only'
    | 'queued'
    | 'sending'
    | 'submitted'
    | 'delivered'
    | 'read'
    | 'retrying'
    | 'failed'
    | 'unknown';
  dryRun: boolean;
  submittedAt?: string; // ISO datetime
  deliveredAt?: string;
  readAt?: string;
  reasonCode?: string;
}
```

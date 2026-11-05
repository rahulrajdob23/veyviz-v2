import { normalizeDeliveryRecipient, type DeliveryChannel, type DeliverySourceDomain } from './delivery-outbox';

declare function require(moduleName: string): {
  createHash: (algorithm: string) => {
    update: (data: string) => { digest: (encoding: 'hex') => string };
  };
};

const { createHash } = require('crypto');

/**
 * Node-only, and deliberately NOT re-exported from the package barrel.
 *
 * The browser bundle for apps/web imports `@veyviz/shared`, and that barrel is
 * CommonJS `__exportStar`, so it cannot be tree-shaken: one module reaching
 * Node `crypto` pulls Next's crypto polyfill onto every screen that touches
 * shared types. Only the three delivery-outbox services hash a recipient, and
 * they all run on Node, so this lives on its own deep path instead. Import it
 * as `@veyviz/shared/dist/domain/delivery-outbox-hash`.
 *
 * The saving has not been measured as a byte count on this host, so do not
 * quote one. What is checked: after the split, no file emitted into
 * `apps/web/.next/static` matches `crypto-browserify`, `createHash`,
 * `randomBytes` or `node:crypto`.
 */
export function hashDeliveryRecipient(recipient: string) {
  return `sha256:${createHash('sha256')
    .update(normalizeDeliveryRecipient(recipient))
    .digest('hex')}`;
}

/** The existing native outbox storage identity; recipientHash is already canonical. */
export function deliveryStorageIdempotencyKey(input: {
  tenantId: string; sourceDomain: DeliverySourceDomain; sourceId: string;
  channel: DeliveryChannel; recipientHash: string;
}) {
  return `sha256:${createHash('sha256')
    .update([input.tenantId,input.sourceDomain,input.sourceId,input.channel,input.recipientHash].join(':'))
    .digest('hex')}`;
}

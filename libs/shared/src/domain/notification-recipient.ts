/**
 * Canonical notification-recipient contact normaliser (E3).
 *
 * The Settings recipient address book is the tenant authority; watchlist and alert-type
 * recipient config select entries from it. Membership checks, broken-reference reports,
 * and the web pickers all key on this form, so there must be exactly one implementation:
 * a contact that matches the book in one service must match it in every other service.
 *
 * WhatsApp contacts appear both bare (`+15550001111`) and provider-prefixed
 * (`whatsapp:+15550001111`); both normalise to the same key.
 */
export type NotificationRecipientChannel = 'email' | 'whatsapp';

export function normalizeRecipientContact(
  channel: NotificationRecipientChannel,
  value?: string | null,
): string {
  const trimmed = (value ?? '').trim();
  if (channel === 'email') {
    return trimmed.toLowerCase();
  }
  return trimmed.replace(/^whatsapp:/i, '').replace(/[\s().-]/g, '');
}

const EMAIL_CONTACT_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// E.164: optional +, 8-15 digits, no leading zero.
const WHATSAPP_CONTACT_PATTERN = /^\+?[1-9]\d{7,14}$/;

/** Write-time shape validation for address-book entries; reads stay lenient. */
export function isValidRecipientContact(
  channel: NotificationRecipientChannel,
  value?: string | null,
): boolean {
  const normalized = normalizeRecipientContact(channel, value);
  if (!normalized) {
    return false;
  }
  return channel === 'email'
    ? EMAIL_CONTACT_PATTERN.test(normalized)
    : WHATSAPP_CONTACT_PATTERN.test(normalized);
}

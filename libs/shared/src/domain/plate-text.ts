/**
 * Canonical licence-plate text normaliser.
 *
 * Allow-list and deny-list matching both key on this form, so there must be exactly one
 * implementation: a plate that matches in one service must match in every other service.
 */
export function normalizePlateText(value?: string | null): string {
  return (value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

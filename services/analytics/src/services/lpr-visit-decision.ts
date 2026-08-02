/**
 * The set of outcomes an operator can record against an LPR visit, and the words
 * the product shows for each one.
 *
 * Two services in this package needed both: the query service validates the
 * decision an operator submits, and the analytics service puts the label on the
 * notification that goes out. They had a copy each, so a new decision — or a
 * reworded one — could reach the operator's screen and not the notification.
 */
export const LPR_VISIT_DECISIONS = [
  'denied_entry',
  'authorized_once',
  'authorized_by_manager',
  'false_read',
  'escalated',
  'resolved',
] as const;

export type LprVisitDecisionValue = (typeof LPR_VISIT_DECISIONS)[number];

export function isLprVisitDecision(
  value: string,
): value is LprVisitDecisionValue {
  return LPR_VISIT_DECISIONS.includes(value as LprVisitDecisionValue);
}

export function formatLprVisitDecisionLabel(
  value: LprVisitDecisionValue,
): string {
  if (value === 'denied_entry') return 'Denied entry';
  if (value === 'authorized_once') return 'Authorized once';
  if (value === 'authorized_by_manager') return 'Authorized by manager';
  if (value === 'false_read') return 'False read';
  if (value === 'escalated') return 'Escalated';
  return 'Resolved';
}

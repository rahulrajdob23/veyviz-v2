'use client';

import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useLocale } from 'next-intl';
import { LinkedIncidentTask } from './linked-incident-task';
import { hasAccess, OPERATIONS_LEDGER_NAV_ACCESS } from '@/lib/access-control';
import { OperationsLedgerWorkspace } from './operations-ledger-workspace';
import { AlertsTriageAudit } from './alerts-triage-audit';
import { ManualGuestDesk } from './manual-guest-desk';
import { SupervisionWorkspace } from '@/components/supervision/supervision-workspace';

export function OperationsLedgerEntry({ hasIncident, incidentId, eventId }: { hasIncident: boolean; incidentId?: string | string[]; eventId?: string | string[] }) {
  const { access, loading, error } = useEffectiveAccess();
  const locale = useLocale();
  if (loading || error) return null;
  const ledger = hasAccess(access, OPERATIONS_LEDGER_NAV_ACCESS);
  const visits = hasAccess(access, { any: ['operations.ledger_visits.read'] });
  if (eventId !== undefined) return ledger ? <LinkedIncidentTask eventId={eventId} /> : <p role="alert">{locale.startsWith('ar') ? 'سياق الاستجابة غير متاح.' : 'Staff response is unavailable.'}</p>;
  if (hasIncident) return ledger ? <AlertsTriageAudit incidentId={incidentId} /> : <p role="alert">{locale.startsWith('ar') ? 'سجل الحوادث غير متاح لصلاحياتك.' : 'Incident history is unavailable for your access.'}</p>;
  return <>{visits && <ManualGuestDesk />}{ledger && <><SupervisionWorkspace /><OperationsLedgerWorkspace /></>}</>;
}

'use client';

import * as React from 'react';
import {
  flushReportRecipientsQueue,
  getReportRecipientsQueueCount,
  getReportRecipientsSnapshot,
  normalizeEmails,
  normalizeRecipientSites,
  type ReportRecipientSites,
  PWA_QUEUE_EVENT,
  queueReportRecipientsUpdate,
  setReportRecipientsSnapshot,
} from '@/lib/pwa/report-recipients';

type LoadError = {
  kind: 'access' | 'offline' | 'transient';
  message: string;
};

function isTransientError(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const status =
    typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined;
  if (typeof status === 'number') {
    return status >= 500;
  }
  const message = (error as Error).message?.toLowerCase() ?? '';
  return message.includes('fetch') || message.includes('network') || message.includes('timeout');
}

type UseReportRecipientsOfflineResult = {
  apiError: LoadError | null;
  emails: string[];
  recipientSites: ReportRecipientSites[];
  lastUpdatedAt: number | null;
  loadRecipients: () => Promise<void>;
  loading: boolean;
  pendingSync: boolean;
  queueCount: number;
  saveRecipients: (next: string[], assignments?: ReportRecipientSites[]) => Promise<'saved' | 'queued'>;
  saving: boolean;
};

export function useReportRecipientsOffline(scope: string): UseReportRecipientsOfflineResult {
  const [emails, setEmails] = React.useState<string[]>([]);
  const [recipientSites, setRecipientSites] = React.useState<ReportRecipientSites[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [queueCount, setQueueCount] = React.useState(0);
  const [pendingSync, setPendingSync] = React.useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = React.useState<number | null>(null);
  const [apiError, setApiError] = React.useState<LoadError | null>(null);

  const refreshQueueCount = React.useCallback(async () => {
    const count = await getReportRecipientsQueueCount(scope);
    setQueueCount(count);
    setPendingSync(count > 0);
  }, [scope]);

  const loadRecipients = React.useCallback(async () => {
    setLoading(true);

    const snapshot = await getReportRecipientsSnapshot(scope);
    if (snapshot) {
      setEmails(snapshot.emails);
      setRecipientSites(snapshot.recipientSites ?? []);
      setPendingSync(snapshot.pending);
      setLastUpdatedAt(snapshot.updatedAt);
    }

    if (typeof window !== 'undefined' && !window.navigator.onLine) {
      setApiError(
        snapshot
          ? {
              kind: 'offline',
              message: 'Offline. Showing the last synchronized report delivery list.',
            }
          : {
              kind: 'offline',
              message: 'Offline and no cached report delivery list is available yet.',
            },
      );
      await refreshQueueCount();
      setLoading(false);
      return;
    }

    try {
      const response = await fetch('/web-api/reports/recipients', {
        cache: 'no-store',
        headers: { 'x-pwa-source': 'live' },
      });
      if (!response.ok) {
        const error = new Error(`Status ${response.status}`) as Error & { status?: number };
        error.status = response.status;
        throw error;
      }

      const payload = (await response.json()) as unknown;
      const normalized = normalizeEmails(payload);
      const assignments = normalizeRecipientSites(payload);
      setEmails(normalized);
      setRecipientSites(assignments);
      setPendingSync(false);
      setLastUpdatedAt(Date.now());
      setApiError(null);
      await setReportRecipientsSnapshot(scope, {
        emails: normalized,
        pending: false,
        scope,
        source: 'server',
        updatedAt: Date.now(),
        recipientSites: assignments,
      });
      await refreshQueueCount();
    } catch (error) {
      const status =
        error &&
        typeof error === 'object' &&
        typeof (error as { status?: unknown }).status === 'number'
          ? ((error as { status: number }).status as number)
          : undefined;

      if (status === 403) {
        setApiError({
          kind: 'access',
          message: 'Access denied (missing report.recipients.read permission).',
        });
      } else if (snapshot) {
        setApiError({
          kind: 'transient',
          message: 'Using the last synchronized report delivery list while the API is unavailable.',
        });
      } else {
        setApiError({
          kind: 'transient',
          message: 'Unable to load report delivery emails. Try again when the API is reachable.',
        });
      }
      await refreshQueueCount();
    } finally {
      setLoading(false);
    }
  }, [refreshQueueCount, scope]);

  const saveRecipients = React.useCallback(
    async (next: string[], assignments?: ReportRecipientSites[]) => {
      const previous = emails;
      const previousAssignments = recipientSites;
      const normalized = normalizeEmails(next);
      const nextAssignments = (assignments ?? recipientSites).filter(row => normalized.includes(row.email));
      setSaving(true);
      setEmails(normalized);
      setRecipientSites(nextAssignments);

      try {
        if (typeof window !== 'undefined' && !window.navigator.onLine) {
          await queueReportRecipientsUpdate(scope, normalized, assignments);
          setPendingSync(true);
          setLastUpdatedAt(Date.now());
          setApiError({
            kind: 'offline',
            message: 'Offline. The change is queued and will sync after reconnect.',
          });
          await refreshQueueCount();
          return 'queued';
        }

        const response = await fetch('/web-api/reports/recipients', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-pwa-source': 'live',
          },
          body: JSON.stringify({ emails: normalized, ...(assignments !== undefined
            ? { delivery: { email: { recipientSites: nextAssignments } } } : {}) }),
        });

        if (!response.ok) {
          const error = new Error(`Status ${response.status}`) as Error & { status?: number };
          error.status = response.status;
          throw error;
        }

        const payload = (await response.json()) as unknown;
        const confirmed = normalizeEmails(payload);
        const nextEmails = confirmed;
        const confirmedAssignments = normalizeRecipientSites(payload);
        setEmails(nextEmails);
        setRecipientSites(confirmedAssignments);
        setPendingSync(false);
        setLastUpdatedAt(Date.now());
        setApiError(null);
        await setReportRecipientsSnapshot(scope, {
          emails: nextEmails,
          pending: false,
          scope,
          source: 'server',
          updatedAt: Date.now(),
          recipientSites: confirmedAssignments,
        });
        await refreshQueueCount();
        return 'saved';
      } catch (error) {
        if (isTransientError(error)) {
          await queueReportRecipientsUpdate(scope, normalized, assignments);
          setPendingSync(true);
          setLastUpdatedAt(Date.now());
          setApiError({
            kind: 'transient',
            message: 'The API is unavailable. The change was queued for replay.',
          });
          await refreshQueueCount();
          return 'queued';
        }

        setEmails(previous);
        setRecipientSites(previousAssignments);
        throw error;
      } finally {
        setSaving(false);
      }
    },
    [emails, recipientSites, refreshQueueCount, scope],
  );

  React.useEffect(() => {
    void loadRecipients();
  }, [loadRecipients]);

  React.useEffect(() => {
    const handleQueueChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string }>).detail;
      if (!detail?.scope || detail.scope === scope) {
        void refreshQueueCount();
      }
    };
    const handleOnline = () => {
      void flushReportRecipientsQueue(scope).then(() => {
        void loadRecipients();
      });
    };

    window.addEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
      window.removeEventListener('online', handleOnline);
    };
  }, [loadRecipients, refreshQueueCount, scope]);

  return {
    apiError,
    emails,
    recipientSites,
    lastUpdatedAt,
    loadRecipients,
    loading,
    pendingSync,
    queueCount,
    saveRecipients,
    saving,
  };
}

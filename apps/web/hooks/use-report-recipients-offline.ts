'use client';

import * as React from 'react';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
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
  saveRecipients: (next: string[], assignments?: ReportRecipientSites[]) => Promise<'saved' | 'queued' | 'cancelled'>;
  saving: boolean;
};

export function useReportRecipientsOffline(scope: string): UseReportRecipientsOfflineResult {
  const lifetime = React.useMemo(() => ({ scope, controller: new AbortController() }), [scope]);
  const lifetimeRef = React.useRef(lifetime);
  lifetimeRef.current = lifetime;
  const isCurrent = React.useCallback(() => Boolean(scope) && lifetimeRef.current === lifetime && !lifetime.controller.signal.aborted, [scope, lifetime]);
  const [emails, setEmails] = React.useState<string[]>([]);
  const [recipientSites, setRecipientSites] = React.useState<ReportRecipientSites[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [queueCount, setQueueCount] = React.useState(0);
  const [pendingSync, setPendingSync] = React.useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = React.useState<number | null>(null);
  const [apiError, setApiError] = React.useState<LoadError | null>(null);
  const [visibleLifetime, setVisibleLifetime] = React.useState(lifetime);
  if (visibleLifetime !== lifetime) {
    setVisibleLifetime(lifetime);
    setEmails([]); setRecipientSites([]); setLoading(true); setSaving(false);
    setQueueCount(0); setPendingSync(false); setLastUpdatedAt(null); setApiError(null);
  }
  React.useEffect(() => {
    if (lifetime.controller.signal.aborted) lifetime.controller = new AbortController();
    return () => lifetime.controller.abort();
  }, [lifetime]);

  const refreshQueueCount = React.useCallback(async () => {
    if (!isCurrent()) return;
    const count = await getReportRecipientsQueueCount(scope);
    if (!isCurrent()) return;
    setQueueCount(count);
    setPendingSync(count > 0);
  }, [scope, isCurrent]);

  const loadRecipients = React.useCallback(async () => {
    if (!isCurrent()) return;
    setLoading(true);

    const snapshot = await getReportRecipientsSnapshot(scope);
    if (!isCurrent()) return;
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
      if (!isCurrent()) return;
      setLoading(false);
      return;
    }

    try {
      const response = await authenticatedFetch(scope, '/web-api/reports/recipients', {
        signal: lifetime.controller.signal,
        cache: 'no-store',
        headers: { 'x-pwa-source': 'live' },
      });
      if (!response.ok) {
        const error = new Error(`Status ${response.status}`) as Error & { status?: number };
        error.status = response.status;
        throw error;
      }

      const payload = (await response.json()) as unknown;
      if (!isCurrent()) return;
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
      if (!isCurrent()) return;
      const status =
        error &&
        typeof error === 'object' &&
        typeof (error as { status?: unknown }).status === 'number'
          ? ((error as { status: number }).status as number)
          : undefined;

      if (status === 403) {
        setEmails([]); setRecipientSites([]); setLastUpdatedAt(null);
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
      if (isCurrent()) setLoading(false);
    }
  }, [refreshQueueCount, scope, isCurrent, lifetime]);

  const saveRecipients = React.useCallback(
    async (next: string[], assignments?: ReportRecipientSites[]) => {
      if (!isCurrent()) return 'cancelled';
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
          if (!isCurrent()) return 'cancelled';
          setPendingSync(true);
          setLastUpdatedAt(Date.now());
          setApiError({
            kind: 'offline',
            message: 'Offline. The change is queued and will sync after reconnect.',
          });
          await refreshQueueCount();
          if (!isCurrent()) return 'cancelled';
          return 'queued';
        }

        const response = await authenticatedFetch(scope, '/web-api/reports/recipients', {
          signal: lifetime.controller.signal,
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
        if (!isCurrent()) return 'cancelled';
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
        if (!isCurrent()) return 'cancelled';
        return 'saved';
      } catch (error) {
        if (!isCurrent()) return 'cancelled';
        if (isTransientError(error)) {
          await queueReportRecipientsUpdate(scope, normalized, assignments);
          if (!isCurrent()) return 'cancelled';
          setPendingSync(true);
          setLastUpdatedAt(Date.now());
          setApiError({
            kind: 'transient',
            message: 'The API is unavailable. The change was queued for replay.',
          });
          await refreshQueueCount();
          if (!isCurrent()) return 'cancelled';
          return 'queued';
        }

        setEmails(previous);
        setRecipientSites(previousAssignments);
        throw error;
      } finally {
        if (isCurrent()) setSaving(false);
      }
    },
    [emails, recipientSites, refreshQueueCount, scope, isCurrent, lifetime],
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
      if (!isCurrent()) return;
      void flushReportRecipientsQueue(scope, lifetime.controller.signal, isCurrent).then(() => {
        if (isCurrent()) void loadRecipients();
      });
    };

    window.addEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
      window.removeEventListener('online', handleOnline);
    };
  }, [loadRecipients, refreshQueueCount, scope, isCurrent, lifetime]);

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

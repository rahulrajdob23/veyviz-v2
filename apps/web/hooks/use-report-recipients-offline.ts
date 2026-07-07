'use client';

import * as React from 'react';
import {
  flushReportRecipientsQueue,
  getReportRecipientsQueueCount,
  getReportRecipientsSnapshot,
  PWA_QUEUE_EVENT,
  queueReportRecipientsUpdate,
  setReportRecipientsSnapshot,
} from '@/lib/pwa/report-recipients';

type LoadError = {
  kind: 'access' | 'offline' | 'transient';
  message: string;
};

function normalizeEmails(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry.trim().toLowerCase() : ''))
      .filter((entry): entry is string => Boolean(entry));
  }

  if (value && typeof value === 'object') {
    const maybeObject = value as { emails?: unknown; items?: unknown; data?: unknown };
    if (Array.isArray(maybeObject.emails)) return normalizeEmails(maybeObject.emails);
    if (Array.isArray(maybeObject.items)) return normalizeEmails(maybeObject.items);
    if (Array.isArray(maybeObject.data)) return normalizeEmails(maybeObject.data);
  }

  return [];
}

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
  lastUpdatedAt: number | null;
  loadRecipients: () => Promise<void>;
  loading: boolean;
  pendingSync: boolean;
  queueCount: number;
  saveRecipients: (next: string[]) => Promise<'saved' | 'queued'>;
  saving: boolean;
};

export function useReportRecipientsOffline(scope: string): UseReportRecipientsOfflineResult {
  const [emails, setEmails] = React.useState<string[]>([]);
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
      setEmails(normalized);
      setPendingSync(false);
      setLastUpdatedAt(Date.now());
      setApiError(null);
      await setReportRecipientsSnapshot(scope, {
        emails: normalized,
        pending: false,
        scope,
        source: 'server',
        updatedAt: Date.now(),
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
    async (next: string[]) => {
      const previous = emails;
      const normalized = normalizeEmails(next);
      setSaving(true);
      setEmails(normalized);

      try {
        if (typeof window !== 'undefined' && !window.navigator.onLine) {
          await queueReportRecipientsUpdate(scope, normalized);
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
          body: JSON.stringify({ emails: normalized }),
        });

        if (!response.ok) {
          const error = new Error(`Status ${response.status}`) as Error & { status?: number };
          error.status = response.status;
          throw error;
        }

        const payload = (await response.json()) as unknown;
        const confirmed = normalizeEmails(payload);
        const nextEmails = confirmed.length ? confirmed : normalized;
        setEmails(nextEmails);
        setPendingSync(false);
        setLastUpdatedAt(Date.now());
        setApiError(null);
        await setReportRecipientsSnapshot(scope, {
          emails: nextEmails,
          pending: false,
          scope,
          source: 'server',
          updatedAt: Date.now(),
        });
        await refreshQueueCount();
        return 'saved';
      } catch (error) {
        if (isTransientError(error)) {
          await queueReportRecipientsUpdate(scope, normalized);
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
        throw error;
      } finally {
        setSaving(false);
      }
    },
    [emails, refreshQueueCount, scope],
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
    lastUpdatedAt,
    loadRecipients,
    loading,
    pendingSync,
    queueCount,
    saveRecipients,
    saving,
  };
}

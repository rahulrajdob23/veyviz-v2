'use client';

import {
  deleteKv,
  getKv,
  listQueueRecords,
  putQueueRecord,
  removeQueueRecord,
  setKv,
  type QueueRecord,
} from '@/lib/pwa/indexed-db';
import { PWA_QUEUE_EVENT } from '@/lib/pwa/events';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

const SNAPSHOT_PREFIX = 'report-recipients:snapshot:';
const QUEUE_KIND = 'report-recipients-put';
export { PWA_QUEUE_EVENT } from '@/lib/pwa/events';

export type ReportRecipientsSnapshot = {
  emails: string[];
  pending: boolean;
  scope: string;
  source: 'server' | 'queued';
  updatedAt: number;
  recipientSites?: ReportRecipientSites[];
};

export type ReportRecipientSites = { email: string; siteIds: string[] };
type ReportRecipientsPayload = {
  emails: string[];
  recipientSites?: ReportRecipientSites[];
};

export function normalizeRecipientSites(value: unknown): ReportRecipientSites[] {
  const rows = Array.isArray(value) ? value : value && typeof value === 'object'
    ? (value as { delivery?: { email?: { recipientSites?: unknown } } }).delivery?.email?.recipientSites : undefined;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    if (!row || typeof row !== 'object' || !Array.isArray(row.siteIds)) return [];
    const email = normalizeEmails([row.email])[0];
    return email ? [{ email, siteIds: [...new Set<string>(row.siteIds.filter(
      (id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()) && id !== 'all' && id !== '*',
    ).map((id: string) => id.trim()))].sort() }] : [];
  });
}

function snapshotKey(scope: string) {
  return `${SNAPSHOT_PREFIX}${scope}`;
}

function notifyQueueChanged(scope?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PWA_QUEUE_EVENT, { detail: { scope } }));
}

/**
 * Accepts either a bare array or any of the envelope shapes the recipients endpoint has used.
 * Shape-normalising only — the server route runs its own stricter address validation, and this
 * must not be mistaken for it.
 */
export function normalizeEmails(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry.trim().toLowerCase() : ''))
      .filter((entry): entry is string => Boolean(entry));
  }

  if (value && typeof value === 'object') {
    const maybeObject = value as { emails?: unknown; data?: unknown; items?: unknown };
    if (Array.isArray(maybeObject.emails)) return normalizeEmails(maybeObject.emails);
    if (Array.isArray(maybeObject.data)) return normalizeEmails(maybeObject.data);
    if (Array.isArray(maybeObject.items)) return normalizeEmails(maybeObject.items);
  }

  return [];
}

export async function getReportRecipientsSnapshot(scope: string) {
  return getKv<ReportRecipientsSnapshot>(snapshotKey(scope));
}

export async function setReportRecipientsSnapshot(
  scope: string,
  snapshot: ReportRecipientsSnapshot,
) {
  await setKv(snapshotKey(scope), snapshot);
  notifyQueueChanged(scope);
}

export async function getReportRecipientsQueue(scope: string) {
  return listQueueRecords<ReportRecipientsPayload>(QUEUE_KIND, scope);
}

export async function getReportRecipientsQueueCount(scope: string) {
  const items = await getReportRecipientsQueue(scope);
  return items.length;
}

export async function queueReportRecipientsUpdate(scope: string, emails: string[], assignments?: ReportRecipientSites[]) {
  const existing = await getReportRecipientsQueue(scope);
  const snapshot = await getReportRecipientsSnapshot(scope);
  const intended = assignments ?? existing.at(-1)?.payload.recipientSites;
  const recipientSites = intended?.filter(row => normalizeEmails(emails).includes(row.email));
  await Promise.all(existing.map((entry) => removeQueueRecord(entry.id)));

  await putQueueRecord<ReportRecipientsPayload>({
    id: `${QUEUE_KIND}:${scope}`,
    attempts: 0,
    createdAt: Date.now(),
    kind: QUEUE_KIND,
    payload: { emails: normalizeEmails(emails), ...(recipientSites !== undefined ? { recipientSites } : {}) },
    scope,
  });

  await setReportRecipientsSnapshot(scope, {
    emails: normalizeEmails(emails),
    pending: true,
    scope,
    source: 'queued',
    updatedAt: Date.now(),
    recipientSites: recipientSites ?? snapshot?.recipientSites?.filter(row => normalizeEmails(emails).includes(row.email)) ?? [],
  });

  notifyQueueChanged(scope);
}

export async function clearReportRecipientsScope(scope: string) {
  const existing = await getReportRecipientsQueue(scope);
  await Promise.all(existing.map((entry) => removeQueueRecord(entry.id)));
  await deleteKv(snapshotKey(scope));
  notifyQueueChanged(scope);
}

async function replayItem(entry: QueueRecord<ReportRecipientsPayload>, signal?: AbortSignal, isCurrent = () => true) {
  const check = () => { if (signal?.aborted || !isCurrent()) throw new DOMException('Aborted', 'AbortError'); };
  check();
  const response = await authenticatedFetch(entry.scope, '/web-api/reports/recipients', {
    signal,
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'x-pwa-replay': '1',
    },
    body: JSON.stringify({ emails: entry.payload.emails, ...(entry.payload.recipientSites !== undefined
      ? { delivery: { email: { recipientSites: entry.payload.recipientSites } } } : {}) }),
  });

  check();
  if (!response.ok) {
    const nextRecord: QueueRecord<ReportRecipientsPayload> = {
      ...entry,
      attempts: entry.attempts + 1,
      lastError: `Status ${response.status}`,
    };
    await putQueueRecord(nextRecord);
    throw new Error(`Status ${response.status}`);
  }

  const payload = (await response.json()) as unknown;
  check();
  const normalized = normalizeEmails(payload);
  await setReportRecipientsSnapshot(entry.scope, {
    emails: normalized,
    pending: false,
    scope: entry.scope,
    source: 'server',
    updatedAt: Date.now(),
    recipientSites: normalizeRecipientSites(payload),
  });
  check();
  await removeQueueRecord(entry.id);
}

export async function flushReportRecipientsQueue(scope: string, signal?: AbortSignal, isCurrent = () => true) {
  if (!scope || signal?.aborted || !isCurrent() || typeof window === 'undefined' || !window.navigator.onLine) {
    return { failed: 0, flushed: 0 };
  }

  const entries = await getReportRecipientsQueue(scope);
  let flushed = 0;
  let failed = 0;

  for (const entry of entries) {
    if (signal?.aborted || !isCurrent()) break;
    try {
      await replayItem(entry, signal, isCurrent);
      flushed += 1;
    } catch {
      if (signal?.aborted || !isCurrent()) break;
      failed += 1;
      break;
    }
  }

  notifyQueueChanged(scope);
  return { failed, flushed };
}

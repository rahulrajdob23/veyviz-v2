import { createHash } from 'node:crypto';
import type {
  ResolvedNotificationRecipientSnapshot,
  WatchlistMatchDecisionEvidence,
  WatchlistResolvedPolicySummary,
} from '../../../../libs/contracts/dist/customer-stabilization-v1-3';

export type RecipientMode = 'inherit' | 'add' | 'replace' | 'mute';
type NotificationMap = { email?: string[]; whatsapp?: string[] };

export function decideWatchlistMatch(input: {
  tenantId: string;
  alertId: string;
  watchlistPersonId: string;
  score: number;
  threshold?: number;
  thresholdRevision?: string;
  decidedAt: string;
}): WatchlistMatchDecisionEvidence {
  if (!Number.isFinite(input.score) || input.score < 0 || input.score > 1) {
    throw new Error('watchlist_score_not_normalized');
  }
  const historical =
    input.threshold !== undefined &&
    Number.isFinite(input.threshold) &&
    input.threshold >= 0 &&
    input.threshold <= 1 &&
    Boolean(input.thresholdRevision?.trim());
  return {
    tenantId: input.tenantId,
    alertId: input.alertId,
    watchlistPersonId: input.watchlistPersonId,
    score: input.score,
    appliedThreshold: historical ? input.threshold : undefined,
    thresholdRevision: historical ? input.thresholdRevision : undefined,
    decision: !historical
      ? 'indeterminate'
      : input.score >= input.threshold!
        ? 'accepted'
        : 'below_threshold',
    reasonCode: historical ? undefined : 'historical_threshold_unavailable',
    decidedAt: input.decidedAt,
  };
}

export function resolveWatchlistPolicy(input: {
  tenantId: string;
  watchlistPersonId: string;
  policyRevision: string;
  mode?: RecipientMode;
  globalNotifications?: NotificationMap;
  personNotifications?: NotificationMap;
  notificationsEnabled: boolean;
  severities?: Array<'low' | 'medium' | 'high' | 'critical'>;
  resolvedAt: string;
}): WatchlistResolvedPolicySummary {
  const mode = input.mode ?? 'inherit';
  const global = recipients(input.tenantId, input.globalNotifications, input.resolvedAt);
  const person = recipients(input.tenantId, input.personNotifications, input.resolvedAt);
  const resolved =
    !input.notificationsEnabled || mode === 'mute'
      ? []
      : mode === 'replace'
        ? person
        : mode === 'add'
          ? dedupe([...global, ...person])
          : global;
  return {
    tenantId: input.tenantId,
    watchlistPersonId: input.watchlistPersonId,
    policyRevision: input.policyRevision,
    recipientMode: mode,
    notificationsEnabled: input.notificationsEnabled,
    severities: input.severities ?? [],
    recipients: resolved,
    resolvedAt: input.resolvedAt,
  };
}

function recipients(
  tenantId: string,
  source: NotificationMap | undefined,
  resolvedAt: string,
): ResolvedNotificationRecipientSnapshot[] {
  return (['email', 'whatsapp'] as const).flatMap((channel) =>
    (source?.[channel] ?? []).map((destination) => ({
      recipientId: opaqueRecipientId(tenantId, channel, destination),
      channel,
      label: channel === 'email' ? 'Email recipient' : 'WhatsApp recipient',
      maskedDestination: mask(destination),
      resolvedAt,
    })),
  );
}

function dedupe(values: ResolvedNotificationRecipientSnapshot[]) {
  return Array.from(new Map(values.map((value) => [value.recipientId, value])).values());
}

function opaqueRecipientId(tenantId: string, channel: 'email' | 'whatsapp', destination: string) {
  const digest = createHash('sha256')
    .update(`${tenantId}\u0000${channel}\u0000${destination.trim()}`)
    .digest('hex');
  return `recipient:${digest.slice(0, 32)}`;
}

function mask(value: string) {
  const trimmed = value.trim();
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  }
  return trimmed.length <= 4 ? '****' : `${'*'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

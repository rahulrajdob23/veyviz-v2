import type {
  CanonicalLprMediaState,
  CanonicalLprSnapshot,
  CanonicalLprVisit,
} from './canonicalModels';

export type NativeLnprCapturePresentation = {
  id: string;
  label: 'Entry capture' | 'Exit capture';
  occurredAt?: string;
  state: CanonicalLprMediaState;
  accessibilityLabel: string;
  metadata: string;
};

export type NativeLnprEvidencePresentation = {
  state: CanonicalLprMediaState;
  message: string;
  /** Opaque owner reference consumed only by the authenticated mobile media proxy. */
  ownerRef?: string;
  alertRef?: string;
  evidenceRef?: string;
};

export function mapNativeLnprMedia(visit: CanonicalLprVisit): {
  evidence: NativeLnprEvidencePresentation;
  captures: NativeLnprCapturePresentation[];
} {
  const refs = visit.relationRefs ?? {};
  const alertRef = opaqueRef(refs.alertRef ?? refs.evidence?.alertRef);
  const evidenceRef = opaqueRef(refs.evidenceRef ?? refs.evidence?.evidenceRef);
  const snapshots = [
    normalizeSnapshot(visit.entrySnapshot, 'entry'),
    normalizeSnapshot(visit.exitSnapshot, 'exit'),
  ].filter((value): value is NormalizedSnapshot => Boolean(value));
  const declaredState = mediaState(refs.evidence?.state);
  const snapshotState = aggregateSnapshotState(snapshots);
  const state = declaredState ?? snapshotState ?? (alertRef || evidenceRef ? 'processing' : 'missing');
  const snapshotOwnerRef = snapshots
    .filter((snapshot) => snapshot.state === 'available' && snapshot.owner === 'alerts')
    .map((snapshot) => snapshot.ownerRef)
    .find(Boolean);
  const ownerRef = state === 'available' ? alertRef ?? snapshotOwnerRef ?? evidenceRef : undefined;

  return {
    evidence: {
      state,
      message: lnprEvidenceMessage(state),
      ...(ownerRef ? { ownerRef } : {}),
      ...(alertRef ? { alertRef } : {}),
      ...(evidenceRef ? { evidenceRef } : {}),
    },
    captures: snapshots.map((snapshot, index) => ({
      id: `${visit.id}-${snapshot.tag}-${index}`,
      label: snapshot.tag === 'entry' ? 'Entry capture' : 'Exit capture',
      occurredAt: snapshot.occurredAt,
      state: snapshot.state,
      accessibilityLabel: `${snapshot.tag === 'entry' ? 'Entry' : 'Exit'} capture ${snapshot.state}`,
      metadata: captureMetadata(snapshot.state),
    })),
  };
}

export function lnprEvidenceMessage(state: CanonicalLprMediaState) {
  if (state === 'available') return 'Evidence is available through an authenticated owner check.';
  if (state === 'restricted') return 'Evidence is restricted for your current role or camera scope.';
  if (state === 'processing') return 'Evidence is still being prepared or verified by its owner.';
  return 'No evidence is available for this visit.';
}

type NormalizedSnapshot = {
  tag: 'entry' | 'exit';
  occurredAt?: string;
  state: CanonicalLprMediaState;
  owner?: 'alerts' | 'recordings';
  ownerRef?: string;
};

function normalizeSnapshot(
  snapshot: CanonicalLprSnapshot | undefined,
  expectedTag: 'entry' | 'exit',
): NormalizedSnapshot | undefined {
  if (!snapshot || snapshot.tag !== expectedTag) return undefined;
  const state = mediaState(snapshot.media?.state) ??
    (opaqueRef(snapshot.relationRefs?.alertRef ?? snapshot.relationRefs?.evidenceRef)
      ? 'processing'
      : 'missing');
  const owner = snapshot.media?.owner;
  const ownerRef = opaqueRef(
    snapshot.media?.ref ?? snapshot.relationRefs?.alertRef ?? snapshot.relationRefs?.evidenceRef,
  );
  return {
    tag: expectedTag,
    occurredAt: timestamp(snapshot.occurredAt ?? snapshot.ts),
    state,
    ...(owner === 'alerts' || owner === 'recordings' ? { owner } : {}),
    ...(ownerRef ? { ownerRef } : {}),
  };
}

function aggregateSnapshotState(snapshots: readonly NormalizedSnapshot[]) {
  if (snapshots.some((snapshot) => snapshot.state === 'available')) return 'available' as const;
  if (snapshots.some((snapshot) => snapshot.state === 'restricted')) return 'restricted' as const;
  if (snapshots.some((snapshot) => snapshot.state === 'processing')) return 'processing' as const;
  if (snapshots.length > 0) return 'missing' as const;
  return undefined;
}

function captureMetadata(state: CanonicalLprMediaState) {
  if (state === 'available') return 'Available after authenticated evidence authorization.';
  if (state === 'restricted') return 'Restricted for the current role or camera scope.';
  if (state === 'processing') return 'Processing; refresh this visit to check again.';
  return 'Capture unavailable.';
}

function mediaState(value: unknown): CanonicalLprMediaState | undefined {
  return value === 'available' || value === 'restricted' || value === 'missing' || value === 'processing'
    ? value
    : undefined;
}

function opaqueRef(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(normalized) && !normalized.includes('://')
    ? normalized
    : undefined;
}

function timestamp(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

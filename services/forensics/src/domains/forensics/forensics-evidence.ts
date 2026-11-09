import { GoneException, NotFoundException } from '@nestjs/common';
import { ForensicsMediaPathSchema } from '@veyviz/contracts';
import type { ForensicsSearchRecord } from '../../services/forensics.types';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';

/** Only the authorized owner's projection is traversed, never a caller-supplied URL. */
export function readForensicsEvidence(projection: unknown, mediaPath: unknown, tenantId: string, grants: readonly ForensicsEvidenceUploadGrant[] = []) {
  const parsed = ForensicsMediaPathSchema.safeParse(mediaPath);
  if (!parsed.success) throw new NotFoundException('Forensics evidence not found');
  let value = projection;
  for (const key of parsed.data) {
    if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) {
      throw new NotFoundException('Forensics evidence not found');
    }
    value = (value as Record<string, unknown>)[key];
  }
  if (!/url$/i.test(parsed.data.at(-1) ?? '') || typeof value !== 'string') {
    throw new NotFoundException('Forensics evidence not found');
  }
  try {
    const uri = new URL(value);
    if (uri.username || uri.password || uri.port) throw new Error('not an owned storage reference');
    if (uri.protocol === 'veyviz-evidence:') {
      const grant = grants.find(grant => grant.locator === value && grant.tenantId === tenantId && grant.completedAt && grant.storedObject?.version);
      if (!grant?.storedObject || grant.storedObject.tenantId !== tenantId || grant.storedObject.owner !== 'forensics' || grant.storedObject.objectKey !== grant.objectKey || !grant.objectKey.startsWith(`tenants/${tenantId}/forensics/uploads/`) || uri.search || uri.hash) throw new Error('no completed owner grant');
      return { tenantId, bucket: undefined, cameraId: grant.storedObject.cameraId, objectKey: grant.objectKey, storedObject: grant.storedObject, contentType: grant.request.contentType, sizeBytes: grant.request.byteLength };
    }
    let bucket: string, objectKey: string;
    if (uri.protocol === 'gs:') {
      bucket = uri.hostname;
      objectKey = decodeURIComponent(uri.pathname.slice(1));
    } else if (uri.protocol === 'https:' && uri.hostname === 'storage.googleapis.com') {
      const [name, ...segments] = uri.pathname.slice(1).split('/');
      bucket = name;
      objectKey = decodeURIComponent(segments.join('/'));
    } else {
      throw new Error('not an owned storage reference');
    }
    if (!/^[a-z0-9][a-z0-9._-]{1,221}[a-z0-9]$/.test(bucket) ||
        !objectKey || objectKey.length > 4000 || objectKey.includes('\\') ||
        objectKey.split('/').some(segment => segment === '.' || segment === '..') ||
        !(objectKey.startsWith(`tenants/${tenantId}/`) || objectKey.startsWith(`${tenantId}/`))) {
      throw new Error('outside tenant storage scope');
    }
    return { tenantId, bucket, objectKey };
  } catch {
    throw new GoneException('Forensics evidence is unavailable through authenticated media');
  }
}


/** Recover the original clip handoff for native matches without persisting a signer URL. */
export function deriveForensicsRecordingUrl(
  record: Pick<ForensicsSearchRecord, 'tenantId' | 'source'>,
  item: { recordingUrl?: string; cameraId?: string; capturedAt?: string;
    sourceSnapshot?: { sourceType?: string; recordingId?: string; cameraId?: string; capturedAt?: string } },
): string | undefined {
  if (item.recordingUrl) return item.recordingUrl;
  const source = record.source, snapshot = item.sourceSnapshot;
  if (source.type !== 'recording' || !source.url || !source.cameraId ||
      source.recordingInterval?.basis !== 'recordings_owner' ||
      snapshot?.sourceType !== 'recording' || snapshot.recordingId !== source.recordingId ||
      snapshot.cameraId !== source.cameraId || item.cameraId !== source.cameraId ||
      !item.capturedAt || snapshot.capturedAt !== item.capturedAt) return undefined;
  const from = Date.parse(source.recordingInterval.from), to = Date.parse(source.recordingInterval.to);
  const capturedAt = Date.parse(item.capturedAt);
  if (![from, to, capturedAt].every(Number.isFinite) || from >= to || capturedAt < from || capturedAt >= to) return undefined;
  try {
    const owned = readForensicsEvidence({ url: source.url }, ['url'], record.tenantId);
    return 'gs://' + owned.bucket + '/' + owned.objectKey.split('/').map(encodeURIComponent).join('/');
  } catch { return undefined; }
}

export function protectForensicsEvidence(
  projection: unknown,
  searchId: string,
  record?: Pick<ForensicsSearchRecord, 'tenantId' | 'source'>,
): unknown {
  const recordingOffset = (value: string, path: string[]): string => {
    const source = record?.source;
    if (!record || source?.type !== 'recording' || !source.url ||
        source.recordingInterval?.basis !== 'recordings_owner' ||
        path.length !== 3 || path[0] !== 'items' || path[2] !== 'recordingUrl') return '';
    const items = (projection as { items?: Array<{ capturedAt?: string }> })?.items;
    const from = Date.parse(source.recordingInterval.from), to = Date.parse(source.recordingInterval.to);
    const capturedAt = Date.parse(items?.[Number(path[1])]?.capturedAt ?? '');
    if (![from, to, capturedAt].every(Number.isFinite) || from >= to || capturedAt < from || capturedAt >= to) return '';
    try {
      const original = readForensicsEvidence({ url: source.url }, ['url'], record.tenantId);
      const result = readForensicsEvidence({ url: value }, ['url'], record.tenantId);
      if (original.bucket === result.bucket && original.objectKey === result.objectKey) {
        return '#t=' + (capturedAt - from) / 1000;
      }
    } catch { /* Unsupported references remain private links without an inferred offset. */ }
    return '';
  };
  const visit = (value: unknown, path: string[]): unknown => {
    if (Array.isArray(value)) return value.map((item, index) => visit(item, [...path, String(index)]));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).filter(([key]) =>
        key !== 'rawSnapshot' && key !== 'storageKey').map(([key, item]) => [key, visit(item, [...path, key])]));
    }
    if (typeof value === 'string' && /^(?:https?|gs|veyviz-evidence):\/\//i.test(value)) {
      if (!/url$/i.test(path.at(-1) ?? '')) return undefined;
      return `/web-api/media/forensics/${encodeURIComponent(searchId)}/evidence?path=${encodeURIComponent(JSON.stringify(path))}${recordingOffset(value, path)}`;
    }
    return value;
  };
  return visit(projection, []);
}

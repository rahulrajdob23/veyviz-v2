import { GoneException, NotFoundException } from '@nestjs/common';
import { ForensicsMediaPathSchema } from '@veyviz/contracts';

/** Only the authorized owner's projection is traversed, never a caller-supplied URL. */
export function readForensicsEvidence(projection: unknown, mediaPath: unknown, tenantId: string) {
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

export function protectForensicsEvidence(projection: unknown, searchId: string): unknown {
  const visit = (value: unknown, path: string[]): unknown => {
    if (Array.isArray(value)) return value.map((item, index) => visit(item, [...path, String(index)]));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).filter(([key]) =>
        key !== 'rawSnapshot' && key !== 'storageKey').map(([key, item]) => [key, visit(item, [...path, key])]));
    }
    if (typeof value === 'string' && /^(?:https?|gs):\/\//i.test(value)) {
      if (!/url$/i.test(path.at(-1) ?? '')) return undefined;
      return `/web-api/media/forensics/${encodeURIComponent(searchId)}/evidence?path=${encodeURIComponent(JSON.stringify(path))}`;
    }
    return value;
  };
  return visit(projection, []);
}

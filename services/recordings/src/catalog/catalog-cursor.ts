import { BadRequestException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CatalogKeySchema } from '@veyviz/contracts/dist/recording-catalog';
import type { CatalogAuthority, CatalogCandidate } from '@veyviz/contracts/dist/recording-catalog';

export type CatalogKey = CatalogCandidate['key'];
type CatalogCursorPurpose = 'list' | 'events' | 'window-events';
export function compareCatalogKeys(a: CatalogKey, b: CatalogKey): number {
  return b.at - a.at || a.owner.localeCompare(b.owner) || a.tie.localeCompare(b.tie);
}
export function mergeCatalogCandidates(sources: CatalogCandidate[][], limit: number) {
  // Each owner returns limit+1 AFTER the same global key. The first limit+1 of
  // their sorted union is sufficient for a complete global keyset page.
  return sources.flat().sort((a, b) => compareCatalogKeys(a.key, b.key)).slice(0, limit + 1);
}
export function catalogScope(tenantId: string, authority: CatalogAuthority, filter: unknown): string {
  const normalized = Object.fromEntries(Object.entries(authority).map(([key, value]) =>
    [key, Array.isArray(value) ? [...new Set(value)].sort() : value]));
  return createHash('sha256').update(JSON.stringify([tenantId, normalized, filter])).digest('hex');
}
export class CatalogCursor {
  constructor(private readonly secret: () => string = () => {
    const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const value = file ? readFileSync(file, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!value) throw new Error('Recordings catalog cursor key is not configured');
    return value;
  }, private readonly now: () => number = Date.now) {}

  encode(key: CatalogKey, scope: string, purpose: CatalogCursorPurpose): string {
    const body = Buffer.from(JSON.stringify({ v: 1, key, scope, purpose, expires: this.now() + 15 * 60_000 })).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }
  decode(cursor: string | undefined, scope: string, purpose: CatalogCursorPurpose): CatalogKey | null {
    if (!cursor) return null;
    try {
      const parts = cursor.split('.');
      if (parts.length !== 2) throw new Error('format');
      const [body, signature] = parts;
      const expected = Buffer.from(this.sign(body));
      const supplied = Buffer.from(signature);
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Error('signature');
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      if (parsed.v !== 1 || parsed.scope !== scope || parsed.purpose !== purpose || !Number.isSafeInteger(parsed.expires) || parsed.expires <= this.now()) throw new Error('binding');
      return CatalogKeySchema.parse(parsed.key);
    } catch {
      throw new BadRequestException('Invalid, expired or out-of-scope catalog cursor');
    }
  }
  private sign(body: string): string {
    return createHmac('sha256', this.secret()).update(`recording-catalog-cursor-v1\n${body}`).digest('base64url');
  }
}

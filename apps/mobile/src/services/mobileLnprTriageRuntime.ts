import * as Crypto from 'expo-crypto';

import type { AuthSession, MobileLnprTriageInput, VeyvizApiPorts } from './veyvizPorts';
import type { NativeAlertAcknowledgementStorage } from './mobileAlertAcknowledgementRuntime';

export type NativeLnprTriageResult =
  | { status: 'recorded'; visitId: string; replayed: boolean; occurredAt: string }
  | { status: 'unauthorized' | 'forbidden' | 'retryable-error' | 'rejected'; visitId: string }
  | {
      status: 'local-error';
      visitId?: string;
      reason:
        | 'invalid-authority'
        | 'invalid-input'
        | 'secure-storage'
        | 'namespace-full'
        | 'random-source';
    };

type Authority = { tenantId: string; principalId: string };
type PendingIntent = Authority & {
  visitId: string;
  decision: MobileLnprTriageInput['decision'];
  note?: string;
  idempotencyKey: string;
  createdAt: string;
};
type StoredBundle = { version: 1; intents: PendingIntent[] };

// Dropped when the selected server changes, by the clear RedesignV2App registers with
// mobileServerEndpoints - it calls purgeAllAuthorities() below. A queued triage decision
// carries an idempotency key minted for the server it was queued against, so left behind
// it would replay at a box under the cloud's key.
// ponytail: registered from the app shell rather than from this constructor, for the same
// reason as the acknowledgement queue - mobileLnprTriageRuntime.contract.test.mjs hands
// `require` to Node for relative specifiers, which cannot load a TypeScript file.
const STORE_KEY = 'veyviz.mobile.lnpr-triage.v1';
const MAX_PENDING = 16;
const MAX_STORED_BYTES = 16_384;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const KEY_PREFIX = 'lnpr_v1_';
const STORAGE_OPTIONS = { requireAuthentication: false };

export class NativeMobileLnprTriageRuntime {
  private readonly inFlight = new Map<string, Promise<NativeLnprTriageResult>>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly options: {
      api: Pick<VeyvizApiPorts, 'triageLnprHit'>;
      secureStorage: NativeAlertAcknowledgementStorage;
      randomBytes?: (length: number) => Promise<Uint8Array>;
      now?: () => Date;
    },
  ) {}

  triage(
    session: AuthSession,
    visitId: string,
    input: Omit<MobileLnprTriageInput, 'idempotencyKey'>,
  ): Promise<NativeLnprTriageResult> {
    const authority = authorityFrom(session);
    const normalizedVisitId = normalizeId(visitId);
    const normalizedInput = normalizeInput(input);
    if (!authority) return Promise.resolve({ status: 'local-error', reason: 'invalid-authority' });
    if (!normalizedVisitId || !normalizedInput) {
      return Promise.resolve({
        status: 'local-error',
        visitId: normalizedVisitId,
        reason: 'invalid-input',
      });
    }
    const scope =
      authority.tenantId + '\u0000' + authority.principalId + '\u0000' + normalizedVisitId;
    const current = this.inFlight.get(scope);
    if (current) return current;
    const operation = this.perform(session, authority, normalizedVisitId, normalizedInput).finally(
      () => {
        if (this.inFlight.get(scope) === operation) this.inFlight.delete(scope);
      },
    );
    this.inFlight.set(scope, operation);
    return operation;
  }

  async purgeAuthority(authority: Authority) {
    const normalized = normalizeAuthority(authority);
    if (!normalized) return false;
    return this.mutate((bundle) => ({
      ...bundle,
      intents: bundle.intents.filter(
        (row) => row.tenantId !== normalized.tenantId || row.principalId !== normalized.principalId,
      ),
    }));
  }

  async purgeAllAuthorities() {
    return this.serial(async () => {
      try {
        await this.options.secureStorage.deleteItemAsync(STORE_KEY, STORAGE_OPTIONS);
        return true;
      } catch {
        return false;
      }
    });
  }

  private async perform(
    session: AuthSession,
    authority: Authority,
    visitId: string,
    input: { decision: MobileLnprTriageInput['decision']; note?: string },
  ): Promise<NativeLnprTriageResult> {
    const prepared = await this.prepare(authority, visitId, input);
    if (!prepared.ok) return prepared.result;
    let result: Awaited<ReturnType<VeyvizApiPorts['triageLnprHit']>>;
    try {
      result = await this.options.api.triageLnprHit(session, visitId, {
        ...input,
        idempotencyKey: prepared.key,
      });
    } catch {
      return { status: 'retryable-error', visitId };
    }
    if (!result.ok) {
      const status = result.error.status ?? 0;
      if (status === 401) return { status: 'unauthorized', visitId };
      if (status === 403) return { status: 'forbidden', visitId };
      if (status === 409 || (!result.error.retryable && status > 0 && status < 500)) {
        return { status: 'rejected', visitId };
      }
      return { status: 'retryable-error', visitId };
    }
    if (
      result.data.status !== 'recorded' ||
      result.data.visitId !== visitId ||
      !result.data.occurredAt
    ) {
      return { status: 'retryable-error', visitId };
    }
    if (!(await this.remove(authority, visitId))) {
      return { status: 'local-error', visitId, reason: 'secure-storage' };
    }
    return {
      status: 'recorded',
      visitId,
      replayed: result.data.replayed,
      occurredAt: result.data.occurredAt,
    };
  }

  private async prepare(
    authority: Authority,
    visitId: string,
    input: { decision: MobileLnprTriageInput['decision']; note?: string },
  ): Promise<{ ok: true; key: string } | { ok: false; result: NativeLnprTriageResult }> {
    return this.serial(async () => {
      const loaded = await this.read();
      if (!loaded.ok) {
        return { ok: false, result: { status: 'local-error', visitId, reason: 'secure-storage' } };
      }
      const prior = loaded.bundle.intents.find((row) => sameScope(row, authority, visitId));
      if (prior) {
        if (prior.decision !== input.decision || prior.note !== input.note) {
          return { ok: false, result: { status: 'local-error', visitId, reason: 'invalid-input' } };
        }
        return { ok: true, key: prior.idempotencyKey };
      }
      if (loaded.bundle.intents.length >= MAX_PENDING) {
        return { ok: false, result: { status: 'local-error', visitId, reason: 'namespace-full' } };
      }
      let bytes: Uint8Array;
      try {
        bytes = await (this.options.randomBytes ?? Crypto.getRandomBytesAsync)(32);
      } catch {
        return { ok: false, result: { status: 'local-error', visitId, reason: 'random-source' } };
      }
      if (!(bytes instanceof Uint8Array) || bytes.length !== 32) {
        return { ok: false, result: { status: 'local-error', visitId, reason: 'random-source' } };
      }
      const intent: PendingIntent = {
        ...authority,
        visitId,
        ...input,
        idempotencyKey: KEY_PREFIX + base64Url(bytes),
        createdAt: (this.options.now ?? (() => new Date()))().toISOString(),
      };
      const bundle = { version: 1 as const, intents: [...loaded.bundle.intents, intent] };
      if (!(await this.write(bundle))) {
        return { ok: false, result: { status: 'local-error', visitId, reason: 'secure-storage' } };
      }
      return { ok: true, key: intent.idempotencyKey };
    });
  }

  private async remove(authority: Authority, visitId: string) {
    return this.mutate((bundle) => ({
      ...bundle,
      intents: bundle.intents.filter((row) => !sameScope(row, authority, visitId)),
    }));
  }

  private async mutate(update: (bundle: StoredBundle) => StoredBundle) {
    return this.serial(async () => {
      const loaded = await this.read();
      if (!loaded.ok) return false;
      return this.write(update(loaded.bundle));
    });
  }

  private async read(): Promise<{ ok: true; bundle: StoredBundle } | { ok: false }> {
    try {
      const value = await this.options.secureStorage.getItemAsync(STORE_KEY, STORAGE_OPTIONS);
      if (!value) return { ok: true, bundle: { version: 1, intents: [] } };
      if (value.length > MAX_STORED_BYTES) throw new Error('oversized');
      const parsed = JSON.parse(value) as unknown;
      if (!isBundle(parsed)) throw new Error('malformed');
      return { ok: true, bundle: parsed };
    } catch {
      try {
        await this.options.secureStorage.deleteItemAsync(STORE_KEY, STORAGE_OPTIONS);
      } catch {}
      return { ok: false };
    }
  }

  private async write(bundle: StoredBundle) {
    try {
      const value = JSON.stringify(bundle);
      if (value.length > MAX_STORED_BYTES) return false;
      if (bundle.intents.length === 0) {
        await this.options.secureStorage.deleteItemAsync(STORE_KEY, STORAGE_OPTIONS);
      } else {
        await this.options.secureStorage.setItemAsync(STORE_KEY, value, STORAGE_OPTIONS);
      }
      return true;
    } catch {
      return false;
    }
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

function authorityFrom(session: AuthSession) {
  return normalizeAuthority({
    tenantId: session.tenantId,
    principalId: session.principalId ?? session.sessionId,
  });
}

function normalizeAuthority(value: { tenantId?: unknown; principalId?: unknown }) {
  const tenantId = normalizeId(value.tenantId);
  const principalId = normalizeId(value.principalId);
  if (!tenantId || !principalId) return undefined;
  return { tenantId, principalId };
}

function normalizeId(value: unknown) {
  return typeof value === 'string' && ID_PATTERN.test(value.trim()) ? value.trim() : undefined;
}

function normalizeInput(input: Omit<MobileLnprTriageInput, 'idempotencyKey'>) {
  const decisions = new Set<MobileLnprTriageInput['decision']>([
    'denied_entry',
    'authorized_once',
    'authorized_by_manager',
    'false_read',
    'escalated',
    'resolved',
  ]);
  if (!decisions.has(input.decision)) return undefined;
  const note = input.note?.trim();
  if (note && note.length > 500) return undefined;
  return { decision: input.decision, ...(note ? { note } : {}) };
}

function sameScope(row: PendingIntent, authority: Authority, visitId: string) {
  return (
    row.tenantId === authority.tenantId &&
    row.principalId === authority.principalId &&
    row.visitId === visitId
  );
}

function isBundle(value: unknown): value is StoredBundle {
  if (!value || typeof value !== 'object') return false;
  const bundle = value as Partial<StoredBundle>;
  if (
    bundle.version !== 1 ||
    !Array.isArray(bundle.intents) ||
    bundle.intents.length > MAX_PENDING
  ) {
    return false;
  }
  return bundle.intents.every((row) => {
    if (!row || typeof row !== 'object') return false;
    const intent = row as PendingIntent;
    return Boolean(
      normalizeAuthority(intent) &&
        normalizeId(intent.visitId) &&
        typeof intent.decision === 'string' &&
        typeof intent.idempotencyKey === 'string' &&
        intent.idempotencyKey.startsWith(KEY_PREFIX) &&
        typeof intent.createdAt === 'string' &&
        (!intent.note || (typeof intent.note === 'string' && intent.note.length <= 500)),
    );
  });
}

function base64Url(bytes: Uint8Array) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1] ?? 0;
    const third = bytes[index + 2] ?? 0;
    const value = (first << 16) | (second << 8) | third;
    output += alphabet[(value >> 18) & 63] ?? '';
    output += alphabet[(value >> 12) & 63] ?? '';
    if (index + 1 < bytes.length) output += alphabet[(value >> 6) & 63] ?? '';
    if (index + 2 < bytes.length) output += alphabet[value & 63] ?? '';
  }
  return output;
}

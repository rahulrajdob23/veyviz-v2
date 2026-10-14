import type { MobileApiError } from './mobileApiClient';
import type { AuthSession, MobileAcknowledgeInput, VeyvizApiPorts } from './veyvizPorts';

export type NativeAlertAcknowledgementStorageOptions = {
  keychainAccessible?: number;
  requireAuthentication?: boolean;
};
export type NativeAlertAcknowledgementStorage = {
  getItemAsync(key: string, options?: NativeAlertAcknowledgementStorageOptions): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: NativeAlertAcknowledgementStorageOptions): Promise<void>;
  deleteItemAsync(key: string, options?: NativeAlertAcknowledgementStorageOptions): Promise<void>;
};
export type NativeAlertAcknowledgementAuthority = { tenantId: string; principalId: string };
export type NativeAlertAcknowledgementResult =
  | { status: 'acknowledged'; alertId: string; terminalStatus: TerminalStatus }
  | { status: 'pending-confirmation'; alertId: string }
  | { status: 'unauthorized' | 'forbidden' | 'retryable-error' | 'rejected'; alertId: string; code: string }
  | { status: 'local-error'; alertId?: string; reason: LocalErrorReason };
export type NativeAlertAcknowledgementRuntimeOptions = {
  api: Pick<VeyvizApiPorts, 'acknowledgeAlert'>;
  secureStorage?: NativeAlertAcknowledgementStorage;
  randomBytes?: (length: number) => Promise<Uint8Array>;
  clock?: () => Date;
  maxPendingIntents?: number;
};

type TerminalStatus = 'acknowledged' | 'resolved' | 'closed';
type LocalErrorReason =
  | 'invalid-authority'
  | 'invalid-alert'
  | 'secure-storage'
  | 'namespace-full'
  | 'random-source'
  | 'invalid-note'
  | 'authority-closed';
type StoredIntent = NativeAlertAcknowledgementAuthority & {
  alertId: string;
  idempotencyKey: string;
  createdAt: string;
  note?: string;
};
type StoredBundle = { version: 1; intents: StoredIntent[] };
type ExpoSecureStoreModule = NativeAlertAcknowledgementStorage & {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: number;
};
type ExpoCryptoModule = { getRandomBytesAsync(length: number): Promise<Uint8Array> };
declare const require: (specifier: string) => unknown;

// Dropped when the selected server changes, by the clear RedesignV2App registers with
// mobileServerEndpoints - it calls purgeAllAuthorities() below. An intent in here carries
// an idempotency key minted for the server it was queued against, and replaying it at a
// box under the cloud's key is not the same request the owner made.
// ponytail: registered from the app shell rather than from this constructor, so it covers
// a switch made while someone is signed in - which is every switch the app can make today,
// nothing outside the signed-in shell calling selectMobileServer. Registering here instead
// needs mobileAlertAcknowledgementRuntime.contract.test.mjs to gain a loader that can
// resolve a relative TypeScript import; it hands `require` straight to Node, which cannot.
const STORE_KEY = 'veyviz.mobile.alert-acknowledgements.v1';
const MAX_STORED_BYTES = 12_288;
const MAX_IDENTIFIER_LENGTH = 256;
const DEFAULT_MAX_PENDING_INTENTS = 16;
const ABSOLUTE_MAX_PENDING_INTENTS = 24;
const RANDOM_BYTES = 32;
const KEY_PREFIX = 'ack_v1_';
const TERMINAL = new Map<string, TerminalStatus>([
  ['ack', 'acknowledged'], ['acknowledged', 'acknowledged'], ['resolved', 'resolved'], ['closed', 'closed'],
]);

type QueueNamespace = { queue: Promise<void>; generation: number; blocked: boolean };
const namespaces = new WeakMap<NativeAlertAcknowledgementStorage, QueueNamespace>();
function namespaceFor(storage?: NativeAlertAcknowledgementStorage): QueueNamespace {
  if (!storage) return { queue: Promise.resolve(), generation: 0, blocked: true };
  let namespace = namespaces.get(storage);
  if (!namespace) {
    namespace = { queue: Promise.resolve(), generation: 0, blocked: false };
    namespaces.set(storage, namespace);
  }
  return namespace;
}

/** Durable, authority-scoped alert acknowledgement intent and replay owner. */
export class NativeMobileAlertAcknowledgementRuntime {
  private readonly api: Pick<VeyvizApiPorts, 'acknowledgeAlert'>;
  private readonly storage?: NativeAlertAcknowledgementStorage;
  private readonly randomBytes: (length: number) => Promise<Uint8Array>;
  private readonly clock: () => Date;
  private readonly maxPending: number;
  private readonly inFlight = new Map<string, Promise<NativeAlertAcknowledgementResult>>();
  private readonly namespace: QueueNamespace;
  private readonly birthGeneration: number;
  private closed = false;
  private get generation() { return this.namespace.generation; }
  private close() {
    this.closed = true;
    this.namespace.blocked = true;
    return ++this.namespace.generation;
  }
  private current(generation: number) {
    return !this.closed && !this.namespace.blocked && this.birthGeneration === generation && this.generation === generation;
  }
  private closedResult(alertId?: string): NativeAlertAcknowledgementResult {
    return { status: 'local-error', alertId, reason: 'authority-closed' };
  }

  constructor(options: NativeAlertAcknowledgementRuntimeOptions) {
    this.api = options.api;
    this.storage = options.secureStorage ?? expoSecureStorage();
    this.namespace = namespaceFor(this.storage);
    this.birthGeneration = this.namespace.generation;
    this.closed = this.namespace.blocked;
    this.randomBytes = options.randomBytes ?? expoRandomBytes;
    this.clock = options.clock ?? (() => new Date());
    this.maxPending = clamp(options.maxPendingIntents, 1, ABSOLUTE_MAX_PENDING_INTENTS, DEFAULT_MAX_PENDING_INTENTS);
  }

  acknowledge(
    session: AuthSession,
    alertId: string,
    input: Omit<MobileAcknowledgeInput, 'idempotencyKey'> = {},
  ): Promise<NativeAlertAcknowledgementResult> {
    const generation = this.generation;
    if (this.storage && !this.current(generation)) return Promise.resolve(this.closedResult(alertId));
    const authority = authorityFromSession(session);
    const normalizedAlertId = normalizeId(alertId);
    if (!authority) return Promise.resolve({ status: 'local-error', reason: 'invalid-authority' });
    if (!normalizedAlertId) return Promise.resolve({ status: 'local-error', reason: 'invalid-alert' });
    const scope = scoped(authority, normalizedAlertId);
    const current = this.inFlight.get(scope);
    if (current) return current;
    const operation = this.perform(session, authority, normalizedAlertId, input, generation).finally(() => {
      if (this.inFlight.get(scope) === operation) this.inFlight.delete(scope);
    });
    this.inFlight.set(scope, operation);
    return operation;
  }

  async confirmTerminalReceipt(
    authority: NativeAlertAcknowledgementAuthority,
    alertId: string,
    receipt: unknown,
  ): Promise<NativeAlertAcknowledgementResult> {
    const generation = this.generation;
    if (this.storage && !this.current(generation)) return this.closedResult(alertId);
    const normalizedAuthority = normalizeAuthority(authority);
    const normalizedAlertId = normalizeId(alertId);
    if (!normalizedAuthority) return { status: 'local-error', reason: 'invalid-authority' };
    if (!normalizedAlertId) return { status: 'local-error', reason: 'invalid-alert' };
    const terminalStatus = terminalFromReceipt(receipt);
    if (!terminalStatus) return { status: 'pending-confirmation', alertId: normalizedAlertId };
    if (!(await this.removeIntent(normalizedAuthority, normalizedAlertId, generation))) {
      if (!this.current(generation)) return this.closedResult(alertId);
      return { status: 'local-error', alertId: normalizedAlertId, reason: 'secure-storage' };
    }
    return this.current(generation) ? { status: 'acknowledged', alertId: normalizedAlertId, terminalStatus } : this.closedResult(alertId);
  }

  async pending(session: AuthSession, alertId: string): Promise<
    { ok: true; intent: { note?: string } | null } | { ok: false }
  > {
    const generation = this.generation;
    const authority = authorityFromSession(session);
    const id = normalizeId(alertId);
    if (!this.storage || !this.current(generation) || !authority || !id) return { ok: false };
    return this.enqueue(async () => {
      if (!this.current(generation)) return { ok: false };
      const loaded = await this.read();
      if (!this.current(generation) || !loaded.ok) return { ok: false };
      const row = loaded.bundle.intents.find(intent => storedScope(intent) === scoped(authority, id));
      return { ok: true, intent: row ? { note: row.note } : null };
    });
  }

  /** Explicitly purge one tenant/account authority during authority change. */
  async purgeAuthority(authority: NativeAlertAcknowledgementAuthority): Promise<boolean> {
    const normalized = normalizeAuthority(authority);
    if (!normalized) return false;
    const generation = this.close();
    if (!this.storage) return false;
    return this.enqueue(async () => {
      const loaded = await this.read();
      if (!loaded.ok) return false;
      try {
        const next = { ...loaded.bundle, intents: loaded.bundle.intents.filter(row => row.tenantId !== normalized.tenantId || row.principalId !== normalized.principalId) };
        if (next.intents.length) await this.write(next);
        else await this.storage!.deleteItemAsync(STORE_KEY, storeOptions());
        if (this.generation === generation) this.namespace.blocked = false;
        return this.generation === generation;
      } catch { return false; }
    });
  }

  /** Explicitly purge all local acknowledgement authority during a full device reset. */
  async purgeAllAuthorities(): Promise<boolean> {
    const generation = this.close();
    if (!this.storage) return false;
    return this.enqueue(async () => {
      try {
        await this.storage!.deleteItemAsync(STORE_KEY, storeOptions());
        if (this.generation === generation) this.namespace.blocked = false;
        return this.generation === generation;
      } catch {
        return false;
      }
    });
  }

  private async perform(
    session: AuthSession,
    authority: NativeAlertAcknowledgementAuthority,
    alertId: string,
    input: Omit<MobileAcknowledgeInput, 'idempotencyKey'>,
    generation: number,
  ): Promise<NativeAlertAcknowledgementResult> {
    if (this.storage && !this.current(generation)) return this.closedResult(alertId);
    const prepared = await this.prepare(authority, alertId, input.note, generation);
    if (!prepared.ok) return prepared.result;
    if (!this.current(generation)) return this.closedResult(alertId);
    let result: Awaited<ReturnType<VeyvizApiPorts['acknowledgeAlert']>>;
    try {
      result = await this.api.acknowledgeAlert(session, alertId, {
        ...(prepared.note ? { note: prepared.note } : {}), idempotencyKey: prepared.key,
      });
    } catch {
      if (!this.current(generation)) return this.closedResult(alertId);
      return { status: 'retryable-error', alertId, code: 'MOBILE_UPSTREAM_UNAVAILABLE' };
    }
    if (!this.current(generation)) return this.closedResult(alertId);
    if (!result.ok) return classifyError(alertId, result.error);
    const terminalStatus = terminalFromReceipt(result.data);
    if (!terminalStatus) return { status: 'pending-confirmation', alertId };
    if (!(await this.removeIntent(authority, alertId, generation))) {
      if (!this.current(generation)) return this.closedResult(alertId);
      return { status: 'local-error', alertId, reason: 'secure-storage' };
    }
    return this.current(generation) ? { status: 'acknowledged', alertId, terminalStatus } : this.closedResult(alertId);
  }

  private async prepare(
    authority: NativeAlertAcknowledgementAuthority,
    alertId: string,
    requestedNote?: string,
    generation = this.generation,
  ): Promise<{ ok: true; key: string; note?: string } | { ok: false; result: NativeAlertAcknowledgementResult }> {
    if (!this.storage) return { ok: false, result: { status: 'local-error', alertId, reason: 'secure-storage' } };
    return this.enqueue(async () => {
      if (!this.current(generation)) return { ok: false, result: this.closedResult(alertId) };
      const loaded = await this.read();
      if (!this.current(generation)) return { ok: false, result: this.closedResult(alertId) };
      if (!loaded.ok) return { ok: false, result: { status: 'local-error', alertId, reason: 'secure-storage' } };
      const scope = scoped(authority, alertId);
      const prior = loaded.bundle.intents.find((row) => storedScope(row) === scope);
      // The body, as well as its key, belongs to the original durable intent.
      if (prior) return { ok: true, key: prior.idempotencyKey, note: prior.note };
      if (requestedNote !== undefined && (typeof requestedNote !== 'string' || requestedNote.trim().length > 1000)) {
        return { ok: false, result: { status: 'local-error', alertId, reason: 'invalid-note' } };
      }
      const note = requestedNote?.trim() || undefined;
      if (loaded.bundle.intents.length >= this.maxPending) {
        return { ok: false, result: { status: 'local-error', alertId, reason: 'namespace-full' } };
      }
      let key: string;
      try {
        const bytes = await this.randomBytes(RANDOM_BYTES);
        if (Object.prototype.toString.call(bytes) !== '[object Uint8Array]' || bytes.length !== RANDOM_BYTES) {
          throw new Error();
        }
        key = `${KEY_PREFIX}${base64Url(bytes)}`;
      } catch {
        if (!this.current(generation)) return { ok: false, result: this.closedResult(alertId) };
        return { ok: false, result: { status: 'local-error', alertId, reason: 'random-source' } };
      }
      const bundle: StoredBundle = {
        version: 1,
        intents: [...loaded.bundle.intents, { ...authority, alertId, idempotencyKey: key, createdAt: this.clock().toISOString(), ...(note ? { note } : {}) }],
      };
      if (!this.current(generation)) return { ok: false, result: this.closedResult(alertId) };
      try {
        await this.write(bundle);
      } catch {
        if (!this.current(generation)) return { ok: false, result: this.closedResult(alertId) };
        return { ok: false, result: { status: 'local-error', alertId, reason: 'secure-storage' } };
      }
      if (!this.current(generation)) return { ok: false, result: this.closedResult(alertId) };
      return { ok: true, key, note };
    });
  }

  private removeIntent(authority: NativeAlertAcknowledgementAuthority, alertId: string, generation: number) {
    const scope = scoped(authority, alertId);
    return this.mutate((bundle) => ({
      ...bundle,
      intents: bundle.intents.filter((row) => storedScope(row) !== scope),
    }), generation);
  }

  private mutate(change: (bundle: StoredBundle) => StoredBundle, generation: number): Promise<boolean> {
    if (!this.storage) return Promise.resolve(false);
    return this.enqueue(async () => {
      if (!this.current(generation)) return false;
      const loaded = await this.read();
      if (!this.current(generation) || !loaded.ok) return false;
      const next = change(loaded.bundle);
      try {
        if (next.intents.length) await this.write(next);
        else await this.storage!.deleteItemAsync(STORE_KEY, storeOptions());
        return this.current(generation);
      } catch {
        return false;
      }
    });
  }

  private async read(): Promise<{ ok: true; bundle: StoredBundle } | { ok: false }> {
    let raw: string | null;
    try {
      raw = await this.storage!.getItemAsync(STORE_KEY, storeOptions());
    } catch {
      return { ok: false };
    }
    if (!raw) return { ok: true, bundle: { version: 1, intents: [] } };
    const bundle = parseBundle(raw, ABSOLUTE_MAX_PENDING_INTENTS);
    if (bundle) return { ok: true, bundle };
    try { await this.storage!.deleteItemAsync(STORE_KEY, storeOptions()); } catch { /* fail closed */ }
    return { ok: false };
  }

  private async write(bundle: StoredBundle) {
    const serialized = JSON.stringify(bundle);
    if (serialized.length > MAX_STORED_BYTES || !parseBundle(serialized, ABSOLUTE_MAX_PENDING_INTENTS)) {
      throw new Error();
    }
    await this.storage!.setItemAsync(STORE_KEY, serialized, storeOptions());
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.namespace.queue.then(operation, operation);
    this.namespace.queue = next.then(() => undefined, () => undefined);
    return next;
  }
}

function authorityFromSession(session: AuthSession) {
  return normalizeAuthority({ tenantId: session?.tenantId ?? '', principalId: session?.principalId ?? '' });
}
function normalizeAuthority(authority: NativeAlertAcknowledgementAuthority) {
  const tenantId = normalizeId(authority?.tenantId);
  const principalId = normalizeId(authority?.principalId);
  return tenantId && principalId ? { tenantId, principalId } : undefined;
}
function normalizeId(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= MAX_IDENTIFIER_LENGTH && /^[a-z0-9._:-]+$/i.test(normalized)
    ? normalized : undefined;
}
function scoped(authority: NativeAlertAcknowledgementAuthority, alertId: string) {
  return `${authority.tenantId.length}:${authority.tenantId}${authority.principalId.length}:${authority.principalId}${alertId.length}:${alertId}`;
}
function storedScope(intent: StoredIntent) { return scoped(intent, intent.alertId); }

function parseBundle(raw: string, maxPending: number): StoredBundle | undefined {
  if (!raw || raw.length > MAX_STORED_BYTES) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBundle>;
    if (parsed.version !== 1 || !Array.isArray(parsed.intents) || parsed.intents.length > maxPending) return undefined;
    const scopes = new Set<string>();
    const intents: StoredIntent[] = [];
    for (const candidate of parsed.intents) {
      if (!candidate || typeof candidate !== 'object') return undefined;
      const row = candidate as Partial<StoredIntent>;
      const authority = normalizeAuthority({ tenantId: row.tenantId ?? '', principalId: row.principalId ?? '' });
      const alertId = normalizeId(row.alertId);
      if (!authority || !alertId || typeof row.idempotencyKey !== 'string' ||
          !/^ack_v1_[A-Za-z0-9_-]{43}$/.test(row.idempotencyKey) || typeof row.createdAt !== 'string' ||
          !Number.isFinite(Date.parse(row.createdAt))) return undefined;
      const scope = scoped(authority, alertId);
      if (scopes.has(scope)) return undefined;
      if (row.note !== undefined && (typeof row.note !== 'string' || !row.note.trim() || row.note.length > 1000)) return undefined;
      scopes.add(scope);
      intents.push({ ...authority, alertId, idempotencyKey: row.idempotencyKey, createdAt: row.createdAt, ...(row.note ? { note: row.note } : {}) });
    }
    return { version: 1, intents };
  } catch { return undefined; }
}

function terminalFromReceipt(value: unknown): TerminalStatus | undefined {
  const pending: unknown[] = [value];
  const seen = new Set<unknown>();
  for (let depth = 0; depth < 4 && pending.length; depth += 1) {
    const count = pending.length;
    for (let index = 0; index < count; index += 1) {
      const item = pending.shift();
      if (!item || typeof item !== 'object' || seen.has(item)) continue;
      seen.add(item);
      const row = item as Record<string, unknown>;
      for (const field of ['status', 'state', 'disposition']) {
        if (typeof row[field] === 'string') {
          const status = TERMINAL.get((row[field] as string).trim().toLowerCase());
          if (status) return status;
        }
      }
      for (const field of ['alert', 'acknowledgement', 'data', 'result']) {
        if (row[field] && typeof row[field] === 'object') pending.push(row[field]);
      }
    }
  }
  return undefined;
}

function classifyError(alertId: string, error: MobileApiError): NativeAlertAcknowledgementResult {
  const code = safeCode(error?.code);
  if (error?.status === 401 || code === 'MOBILE_UNAUTHORIZED' || code === 'MOBILE_SESSION_EXPIRED') {
    return { status: 'unauthorized', alertId, code };
  }
  if (error?.status === 403 || code === 'MOBILE_FORBIDDEN' || code === 'MOBILE_PERMISSION_DENIED') {
    return { status: 'forbidden', alertId, code };
  }
  if (error?.retryable || !error?.status || error.status >= 500) return { status: 'retryable-error', alertId, code };
  return { status: 'rejected', alertId, code };
}
function safeCode(value: unknown) {
  return typeof value === 'string' && /^[A-Z0-9_:-]{1,96}$/.test(value)
    ? value : 'MOBILE_ALERT_ACKNOWLEDGEMENT_FAILED';
}
function secureStoreModule(): ExpoSecureStoreModule | undefined {
  try {
    const module = require('expo-secure-store') as ExpoSecureStoreModule;
    return typeof module?.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY === 'number' ? module : undefined;
  } catch { return undefined; }
}
function storeOptions(): NativeAlertAcknowledgementStorageOptions {
  const module = secureStoreModule();
  return { ...(module ? { keychainAccessible: module.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } : {}), requireAuthentication: false };
}
function expoSecureStorage() {
  const module = secureStoreModule();
  return module && typeof module.getItemAsync === 'function' && typeof module.setItemAsync === 'function' &&
    typeof module.deleteItemAsync === 'function' ? module : undefined;
}
async function expoRandomBytes(length: number) {
  return (require('expo-crypto') as ExpoCryptoModule).getRandomBytesAsync(length);
}
function base64Url(bytes: Uint8Array) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let output = '', accumulator = 0, bits = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 6) { bits -= 6; output += alphabet[(accumulator >>> bits) & 63]; }
  }
  if (bits) output += alphabet[(accumulator << (6 - bits)) & 63];
  return output;
}
function clamp(value: number | undefined, min: number, max: number, fallback: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value!))) : fallback;
}

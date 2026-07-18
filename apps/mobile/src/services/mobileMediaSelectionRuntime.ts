import type { MobileApiResult } from './mobileApiClient';

export type NativeMediaResourceType = 'camera' | 'recording';
export type NativeSelectionResourceType = NativeMediaResourceType | 'alert' | 'lnpr';
export type NativeSelectionContext = { screenId: string; generation: number };

export type SafeNativeMediaSelection = {
  selectionHandle: string;
  resourceType: NativeSelectionResourceType;
  status: 'ready';
};

type NativeMediaSelectionRuntimeOptions = {
  nonceFactory?: () => string | Promise<string>;
};

type OrderedBffSnapshot = {
  nonce: string;
  resourceIds: readonly string[];
  context?: NativeSelectionContext;
};

type HeldSelection = {
  resourceType: NativeSelectionResourceType;
  snapshotNonce: string;
  index: number;
  resourceId: string;
};

export class NativeMediaSelectionRuntime {
  private readonly nonceFactory: () => string | Promise<string>;
  private readonly snapshots = new Map<NativeSelectionResourceType, OrderedBffSnapshot>();
  private readonly selections = new Map<string, HeldSelection>();
  private readonly latestContextByResource = new Map<NativeSelectionResourceType, NativeSelectionContext>();

  constructor(options: NativeMediaSelectionRuntimeOptions = {}) {
    this.nonceFactory = options.nonceFactory ?? secureNonce;
  }

  async replaceOrderedBffState(
    resourceType: NativeSelectionResourceType,
    orderedResourceIds: readonly string[],
    context?: NativeSelectionContext,
  ): Promise<MobileApiResult<{ resourceType: NativeSelectionResourceType; count: number }>> {
    const normalizedContext = normalizeContext(context);
    if (context && !normalizedContext) {
      return validationError('Native selection context is invalid.');
    }
    const latestContext = this.latestContextByResource.get(resourceType);
    if (normalizedContext && latestContext) {
      if (normalizedContext.generation < latestContext.generation) {
        return validationError('Stale native selection state cannot replace the current screen.');
      }
      if (
        normalizedContext.generation === latestContext.generation &&
        normalizedContext.screenId !== latestContext.screenId
      ) {
        return validationError('Native selection context does not match the current screen.');
      }
    }
    const normalized = orderedResourceIds.map(normalizeResourceId);
    if (
      !normalized.length ||
      normalized.some((resourceId) => !resourceId) ||
      new Set(normalized).size !== normalized.length
    ) {
      return validationError(
        'Native media selection requires unique, ordered resource ids from one BFF response.',
      );
    }

    const snapshotNonce = await this.nextNonce();
    if (!snapshotNonce.ok) return snapshotNonce;

    if (normalizedContext) this.latestContextByResource.set(resourceType, normalizedContext);

    this.snapshots.set(resourceType, {
      nonce: snapshotNonce.data,
      resourceIds: Object.freeze([...normalized]) as readonly string[],
      context: normalizedContext,
    });
    this.selections.forEach((selection, handle) => {
      if (selection.resourceType === resourceType) {
        this.selections.delete(handle);
      }
    });

    return {
      ok: true,
      data: { resourceType, count: normalized.length },
      meta: {},
    };
  }

  async createSelectionHandle(
    resourceType: NativeSelectionResourceType,
    orderedIndex: number,
    context?: NativeSelectionContext,
  ): Promise<MobileApiResult<SafeNativeMediaSelection>> {
    const snapshot = this.snapshots.get(resourceType);
    if (
      !snapshot ||
      !contextMatches(snapshot.context, context) ||
      !Number.isInteger(orderedIndex) ||
      orderedIndex < 0
    ) {
      return validationError('Native media selection does not match held BFF state.');
    }
    const resourceId = snapshot.resourceIds[orderedIndex];
    if (!resourceId) {
      return validationError('Native media selection does not match held BFF state.');
    }

    const handleNonce = await this.nextNonce();
    if (!handleNonce.ok) return handleNonce;
    const selectionHandle = `media-selection-v1_${handleNonce.data}`;
    this.selections.set(selectionHandle, {
      resourceType,
      snapshotNonce: snapshot.nonce,
      index: orderedIndex,
      resourceId,
    });

    return {
      ok: true,
      data: { selectionHandle, resourceType, status: 'ready' },
      meta: {},
    };
  }

  resolveSelectionHandle(
    selectionHandle: string,
    expectedResourceType: NativeSelectionResourceType,
    context?: NativeSelectionContext,
  ): MobileApiResult<string> {
    const handle = normalizeHandle(selectionHandle);
    const selection = handle ? this.selections.get(handle) : undefined;
    const snapshot = this.snapshots.get(expectedResourceType);
    if (
      !selection ||
      selection.resourceType !== expectedResourceType ||
      !snapshot ||
      !contextMatches(snapshot.context, context) ||
      snapshot.nonce !== selection.snapshotNonce ||
      snapshot.resourceIds[selection.index] !== selection.resourceId
    ) {
      return validationError('Native media selection handle is invalid or stale.');
    }

    return { ok: true, data: selection.resourceId, meta: {} };
  }

  clear() {
    this.snapshots.clear();
    this.selections.clear();
    this.latestContextByResource.clear();
  }

  private async nextNonce(): Promise<MobileApiResult<string>> {
    try {
      const nonce = normalizeNonce(await this.nonceFactory());
      if (!nonce) {
        return validationError('Secure native media selection nonce is unavailable.');
      }
      return { ok: true, data: nonce, meta: {} };
    } catch {
      return validationError('Secure native media selection nonce is unavailable.');
    }
  }
}

function normalizeContext(context: NativeSelectionContext | undefined) {
  if (!context) return undefined;
  const screenId = typeof context.screenId === 'string' ? context.screenId.trim() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/i.test(screenId)) return undefined;
  if (!Number.isInteger(context.generation) || context.generation < 1) return undefined;
  return { screenId, generation: context.generation };
}

function contextMatches(
  held: NativeSelectionContext | undefined,
  expected: NativeSelectionContext | undefined,
) {
  if (!expected) return true;
  const normalized = normalizeContext(expected);
  return Boolean(
    held &&
    normalized &&
    held.screenId === normalized.screenId &&
    held.generation === normalized.generation,
  );
}

function secureNonce() {
  const cryptoApi = (
    globalThis as unknown as {
      crypto?: {
        randomUUID?: () => string;
        getRandomValues?: (values: Uint8Array) => Uint8Array;
      };
    }
  ).crypto;
  if (cryptoApi?.randomUUID) {
    return cryptoApi.randomUUID().replace(/-/g, '');
  }
  if (cryptoApi?.getRandomValues) {
    const bytes = cryptoApi.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Secure random source unavailable.');
}

function normalizeResourceId(value: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(normalized)
    ? normalized
    : '';
}

function normalizeNonce(value: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z0-9_-]{16,256}$/.test(normalized) ? normalized : '';
}

function normalizeHandle(value: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return /^media-selection-v1_[A-Za-z0-9_-]{16,256}$/.test(normalized)
    ? normalized
    : '';
}

function validationError(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_VALIDATION_FAILED',
      message,
      retryable: false,
    },
    meta: {},
  };
}

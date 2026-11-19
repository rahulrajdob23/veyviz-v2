export const ACCOUNT_CONTEXT_KEY = 'veyviz.mobile.v2.account-context';
export const SIGN_IN_HINT_KEY = 'veyviz.mobile.v2.sign-in-email';

declare const nonEmptyTenantId: unique symbol;

export type NonEmptyTenantId = string & {
  readonly [nonEmptyTenantId]: true;
};

export type SelectedAccount = {
  readonly tenantId: NonEmptyTenantId;
  readonly tenantLabel: string;
  readonly email: string;
  // The person's own name, when the gateway has told us one. Absent on every
  // account saved before this existed, and absent whenever the server sends
  // nothing - the lock screen then greets no one rather than inventing a name.
  readonly displayName?: string;
};

// An email address is not a name. The gateway's displayName can arrive as the
// sign-in address on an older account, and "kgf-studio-admin@veyviz.com" as the
// largest line on the lock screen is exactly the identifier-on-screen rule this
// product forbids. Rejecting it here means no caller can store one by accident.
function personName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && !trimmed.includes('@') ? trimmed : undefined;
}

export type AccountContextStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export function createSelectedAccount(input: {
  tenantId: string;
  tenantLabel: string;
  email: string;
  displayName?: string;
}): SelectedAccount | null {
  const tenantId = input.tenantId.trim();
  const tenantLabel = input.tenantLabel.trim();
  const email = input.email.trim();
  if (!tenantId || !tenantLabel || !email) return null;
  return {
    tenantId: tenantId as NonEmptyTenantId,
    tenantLabel,
    email,
    // Left undefined rather than null or '' when unknown, so it disappears from
    // the stored JSON entirely instead of persisting an empty name.
    displayName: personName(input.displayName),
  };
}

export function parseSelectedAccount(raw: string | null): SelectedAccount | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const candidate = value as Record<string, unknown>;
    if (
      typeof candidate.tenantId !== 'string' ||
      typeof candidate.tenantLabel !== 'string' ||
      typeof candidate.email !== 'string'
    ) {
      return null;
    }
    // A stored name that is missing or the wrong shape drops the name, never the
    // whole account - that would cost a full sign-in over a cosmetic field.
    return createSelectedAccount({
      tenantId: candidate.tenantId,
      tenantLabel: candidate.tenantLabel,
      email: candidate.email,
      displayName: personName(candidate.displayName),
    });
  } catch {
    return null;
  }
}

export async function loadSelectedAccount(
  storage: AccountContextStorage,
): Promise<SelectedAccount | null> {
  try {
    return parseSelectedAccount(await storage.getItemAsync(ACCOUNT_CONTEXT_KEY));
  } catch {
    return null;
  }
}

export async function saveSelectedAccount(
  storage: AccountContextStorage,
  account: SelectedAccount,
): Promise<void> {
  await storage.setItemAsync(ACCOUNT_CONTEXT_KEY, JSON.stringify(account));
  await storage.setItemAsync(SIGN_IN_HINT_KEY, account.email).catch(() => undefined);
}

export async function loadSignInHint(storage: AccountContextStorage): Promise<string | null> {
  try {
    return (await storage.getItemAsync(SIGN_IN_HINT_KEY))?.trim() || null;
  } catch {
    return null;
  }
}

export function clearSelectedAccount(storage: AccountContextStorage): Promise<void> {
  return storage.deleteItemAsync(ACCOUNT_CONTEXT_KEY);
}

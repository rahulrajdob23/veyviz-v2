export const ACCOUNT_CONTEXT_KEY = 'veyviz.mobile.v2.account-context';

declare const nonEmptyTenantId: unique symbol;

export type NonEmptyTenantId = string & {
  readonly [nonEmptyTenantId]: true;
};

export type SelectedAccount = {
  readonly tenantId: NonEmptyTenantId;
  readonly tenantLabel: string;
  readonly email: string;
};

export type AccountContextStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export function createSelectedAccount(input: {
  tenantId: string;
  tenantLabel: string;
  email: string;
}): SelectedAccount | null {
  const tenantId = input.tenantId.trim();
  const tenantLabel = input.tenantLabel.trim();
  const email = input.email.trim();
  if (!tenantId || !tenantLabel || !email) return null;
  return {
    tenantId: tenantId as NonEmptyTenantId,
    tenantLabel,
    email,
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
    return createSelectedAccount({
      tenantId: candidate.tenantId,
      tenantLabel: candidate.tenantLabel,
      email: candidate.email,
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

export function saveSelectedAccount(
  storage: AccountContextStorage,
  account: SelectedAccount,
): Promise<void> {
  return storage.setItemAsync(ACCOUNT_CONTEXT_KEY, JSON.stringify(account));
}

export function clearSelectedAccount(storage: AccountContextStorage): Promise<void> {
  return storage.deleteItemAsync(ACCOUNT_CONTEXT_KEY);
}

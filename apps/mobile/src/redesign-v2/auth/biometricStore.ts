import type { AuthSession } from '../../services/veyvizPorts';
import {
  createBiometricFlagStorage,
  createProtectedStorage,
  type BiometricFlagStorage,
  type ProtectedStorage,
} from './protectedStorage';

export const BIOMETRIC_SESSION_KEY = 'veyviz.mobile.v2.biometric-session';
export const BIOMETRIC_ENABLED_KEY = 'veyviz.mobile.v2.biometric-enabled';

export type BiometricReadResult =
  | { status: 'ok'; session: AuthSession }
  | { status: 'absent' }
  | { status: 'unreadable' };

export type SessionStateCleaner = {
  clearLocalState(): Promise<void>;
};

export type BiometricSessionStoreOptions = {
  secureStore?: unknown;
  sessions: SessionStateCleaner;
};

function requiredString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function isResumable(value: unknown): value is AuthSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<AuthSession>;
  return Boolean(
    requiredString(session.accessToken) &&
      requiredString(session.refreshToken) &&
      requiredString(session.expiresAt) &&
      Number.isFinite(Date.parse(session.expiresAt)) &&
      requiredString(session.sessionId) &&
      requiredString(session.deviceId) &&
      requiredString(session.tenantId) &&
      requiredString(session.principalId),
  );
}

function toStoredSession(session: AuthSession): AuthSession {
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    sessionId: session.sessionId,
    deviceId: session.deviceId,
    tenantId: session.tenantId,
    principalId: session.principalId,
    authMode: session.authMode,
  };
}

export class BiometricSessionStore {
  private readonly protectedStorage: ProtectedStorage;
  private readonly flagStorage: BiometricFlagStorage;
  private readonly sessions: SessionStateCleaner;

  constructor(options: BiometricSessionStoreOptions) {
    this.protectedStorage = createProtectedStorage(options.secureStore);
    this.flagStorage = createBiometricFlagStorage(options.secureStore);
    this.sessions = options.sessions;
  }

  async enable(session: AuthSession): Promise<void> {
    if (!isResumable(session) || !(await this.canUseBiometrics())) {
      throw new Error('Unable to enable biometric session protection.');
    }

    try {
      await this.protectedStorage.setItemAsync(
        BIOMETRIC_SESSION_KEY,
        JSON.stringify(toStoredSession(session)),
      );
      await this.flagStorage.setItemAsync(BIOMETRIC_ENABLED_KEY, 'true');
      // The protected write must succeed before the resumable unprotected copy is removed.
      await this.sessions.clearLocalState();
    } catch {
      await this.invalidate();
      throw new Error('Unable to enable biometric session protection.');
    }
  }

  async read(): Promise<BiometricReadResult> {
    if (!(await this.isEnabled())) return { status: 'absent' };
    if (!(await this.canUseBiometrics())) {
      await this.invalidate();
      return { status: 'unreadable' };
    }

    let raw: string | null;
    try {
      raw = await this.protectedStorage.getItemAsync(BIOMETRIC_SESSION_KEY);
    } catch {
      await this.invalidate();
      return { status: 'unreadable' };
    }

    if (!raw) {
      await this.invalidate();
      return { status: 'unreadable' };
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isResumable(parsed)) {
        await this.invalidate();
        return { status: 'unreadable' };
      }
      return { status: 'ok', session: parsed };
    } catch {
      await this.invalidate();
      return { status: 'unreadable' };
    }
  }

  async disable(): Promise<void> {
    await this.invalidate();
  }

  async isEnabled(): Promise<boolean> {
    try {
      return (await this.flagStorage.getItemAsync(BIOMETRIC_ENABLED_KEY)) === 'true';
    } catch {
      return false;
    }
  }

  async canUseBiometrics(): Promise<boolean> {
    return this.protectedStorage.canUseBiometrics();
  }

  private async invalidate(): Promise<void> {
    try {
      await this.flagStorage.deleteItemAsync(BIOMETRIC_ENABLED_KEY);
    } catch {
      // Reads still fail closed if the platform store is unavailable.
    }
    try {
      await this.protectedStorage.deleteItemAsync(BIOMETRIC_SESSION_KEY);
    } catch {
      // An invalidated keystore key may reject deletion; the enabled flag is already gone.
    }
  }
}

import { registerMobileServerSessionClear, registerMobileServerSessionPresence } from '../../services/mobileServerEndpoints';
import type { AuthSession, AuthSessionRefreshContext } from '../../services/veyvizPorts';
import { classifySecureStoreFailure, type UnlockOutcome } from './biometricState';
import {
  createBiometricFlagStorage,
  createProtectedStorage,
  clearLegacyProtectedSession,
  type BiometricFlagStorage,
  type ProtectedStorage,
  type UnlockMethod,
} from './protectedStorage';

export const BIOMETRIC_SESSION_KEY = 'veyviz.mobile.v2.biometric-session';
export const BIOMETRIC_ENABLED_KEY = 'veyviz.mobile.v2.biometric-enabled';
const SECURE_STORE_VALUE_BYTES_LIMIT = 2_048;

export type BiometricStoredSession = AuthSessionRefreshContext & {
  expiresAt: string;
};

type EnrollableAuthSession = AuthSession & BiometricStoredSession & { accessToken: string };

// 'retry' is the case this type used to be missing, and its absence was the defect: every
// failed read invalidated the enrolment, so cancelling the prompt - or one bad sensor read -
// permanently un-enrolled the owner and sent them back to email and password. A cancel is
// not evidence that the stored session is untrustworthy; it is evidence of nothing at all.
//
//   ok         -> the session was read
//   absent     -> biometric protection was never enabled
//   retry      -> could not read it right now; THE ENROLMENT IS INTACT, offer another go
//   unreadable -> the key or the device's fingerprints changed; the enrolment is destroyed
//   storage-failure -> the enabled flag survived but the protected entry did not; re-enrol
export type BiometricReadResult =
  | { status: 'ok'; session: BiometricStoredSession }
  | { status: 'absent' }
  | { status: 'retry'; reason: UnlockOutcome }
  | { status: 'unreadable' }
  | { status: 'storage-failure' };

export type SessionStateCleaner = {
  clearLocalState(): Promise<void>;
};

export type BiometricSessionStoreOptions = {
  secureStore?: unknown;
  hardwareModule?: unknown;
  sessions: SessionStateCleaner;
};

function requiredString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function isEnrollable(value: unknown): value is EnrollableAuthSession {
  return isStoredSession(value) && requiredString((value as Partial<AuthSession>).accessToken);
}

function isStoredSession(value: unknown): value is BiometricStoredSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<BiometricStoredSession>;
  return Boolean(
    requiredString(session.refreshToken) &&
      requiredString(session.expiresAt) &&
      Number.isFinite(Date.parse(session.expiresAt)) &&
      requiredString(session.sessionId) &&
      requiredString(session.deviceId) &&
      requiredString(session.tenantId) &&
      requiredString(session.principalId) &&
      (session.authMode === undefined ||
        session.authMode === 'pkce' ||
        session.authMode === 'native-credential'),
  );
}

function toStoredSession(session: BiometricStoredSession): BiometricStoredSession {
  return {
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    sessionId: session.sessionId,
    deviceId: session.deviceId,
    tenantId: session.tenantId,
    principalId: session.principalId,
    authMode: session.authMode,
  };
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function serializeSession(session: AuthSession): string {
  if (!isEnrollable(session)) throw new Error('Unable to save biometric session protection.');
  const serialized = JSON.stringify(toStoredSession(session));
  if (utf8ByteLength(serialized) > SECURE_STORE_VALUE_BYTES_LIMIT) {
    throw new Error('Protected session exceeds the secure storage limit.');
  }
  return serialized;
}

export class BiometricSessionStore {
  private readonly protectedStorage: ProtectedStorage;
  private readonly flagStorage: BiometricFlagStorage;
  private readonly sessions: SessionStateCleaner;
  private readonly releaseServerScope: () => void;
  private readonly releaseServerPresence: () => void;
  private generation = 0;
  private updates: Promise<void> = Promise.resolve();
  private readonly legacyStorage: unknown;

  constructor(options: BiometricSessionStoreOptions) {
    this.protectedStorage = createProtectedStorage(options.hardwareModule);
    this.legacyStorage = options.secureStore;
    this.flagStorage = createBiometricFlagStorage(options.secureStore);
    this.sessions = options.sessions;
    // The sealed entry is a SECOND copy of the refresh token, under its own key, and for an
    // enrolled owner it is the ONLY copy left - enable() below deletes the unprotected one
    // on purpose. So the session runtime's own clear removes nothing on the phone this
    // actually ships to, and selecting a different server has to destroy this copy itself
    // or the old server's token survives the switch, survives restart, and comes back on
    // the next fingerprint unlock.
    // ponytail: never unregistered in the app - one store per launch. release() exists for
    // tests, and for a per-server store later that would keep both enrolments instead.
    this.releaseServerScope = registerMobileServerSessionClear(() => this.clearForServerSwitch());
    this.releaseServerPresence = registerMobileServerSessionPresence(() => this.hasSavedSession());
  }

  /** Stops this store being cleared when the selected server changes. */
  release() {
    this.releaseServerScope();
    this.releaseServerPresence();
  }

  // Try every stored copy; a refused deletion blocks the address change and may require re-enrolment.
  private async clearForServerSwitch(): Promise<void> {
    await this.cancel();
    const results = await Promise.allSettled([
      this.protectedStorage.deleteItemAsync(BIOMETRIC_SESSION_KEY),
      clearLegacyProtectedSession(this.legacyStorage),
      this.flagStorage.deleteItemAsync(BIOMETRIC_ENABLED_KEY),
    ]);
    if (results.some((result) => result.status === 'rejected')) throw new Error('Saved session could not be removed before switching server.');
  }

  hasSavedSession(): Promise<boolean> {
    return this.protectedStorage.hasSession(BIOMETRIC_SESSION_KEY);
  }

  async enable(session: AuthSession, method: UnlockMethod = 'fingerprint'): Promise<void> {
    const generation = this.generation;
    const available = method === 'screen-lock' ? await this.canUseScreenLock() : await this.canUseBiometrics();
    if (!isEnrollable(session) || !available || (method === 'screen-lock' && await this.isEnabled())) {
      throw new Error('Unable to enable biometric session protection.');
    }
    if (generation !== this.generation) throw { code: 'cancelled', message: 'Protected operation cancelled.' };

    try {
      // The public-key envelope commits encrypted context without a private-key unlock.
      const serialized = serializeSession(session);
      await this.protectedStorage.setItemAsync(BIOMETRIC_SESSION_KEY, serialized, method);
      if (generation !== this.generation) throw { code: 'cancelled', message: 'Protected operation cancelled.' };
      await this.flagStorage.setItemAsync(BIOMETRIC_ENABLED_KEY, 'true');
      if (generation !== this.generation) throw { code: 'cancelled', message: 'Protected operation cancelled.' };
      await clearLegacyProtectedSession(this.legacyStorage);
      if (generation !== this.generation) throw { code: 'cancelled', message: 'Protected operation cancelled.' };
      // The protected write must succeed before the resumable unprotected copy is removed.
      await this.sessions.clearLocalState();
    } catch (error) {
      const reason = classifySecureStoreFailure(error);
      if (reason === 'cancelled' || reason === 'use-password' || reason === 'lockout') throw error;
      await this.invalidate();
      if (typeof (error as { code?: unknown })?.code === 'string') throw error;
      throw new Error('Unable to enable biometric session protection.');
    }
  }

  /** Updates an enabled encrypted envelope without unlocking its private key or clearing live authority. */
  update(session: AuthSession, isCurrent: () => boolean = () => true): Promise<void> {
    const generation = this.generation;
    const current = () => generation === this.generation && isCurrent();
    const update = this.updates.then(async () => {
      if (!current()) throw { code: 'cancelled', message: 'Encrypted update cancelled.' };
      if (!(await this.isEnabled())) throw new Error('Biometric session protection is not enabled.');
      if (!current()) throw { code: 'cancelled', message: 'Encrypted update cancelled.' };
      await this.protectedStorage.setItemAsync(BIOMETRIC_SESSION_KEY, serializeSession(session));
      if (!current()) throw { code: 'cancelled', message: 'Encrypted update cancelled.' };
    });
    this.updates = update.catch(() => undefined);
    return update;
  }

  async read(): Promise<BiometricReadResult> {
    const generation = this.generation;
    if (!(await this.isEnabled())) return { status: 'absent' };
    if (generation !== this.generation) return { status: 'retry', reason: 'cancelled' };
    // This used to destroy the enrolment. It must not: the check behind canUseBiometrics is
    // expo-secure-store's assertBiometricsSupport, which answers false for a sensor that is
    // merely busy (BIOMETRIC_ERROR_HW_UNAVAILABLE) and for a state the phone could not
    // determine (BIOMETRIC_STATUS_UNKNOWN) as readily as for a phone with no fingerprints
    // left on it. Un-enrolling the owner over a condition that clears itself in a second
    // costs them a full sign-in from scratch - exactly the defect the throw path below was
    // already corrected for, arriving again through the door next to it. The enrolment stays
    // and the owner is offered another go; a sensor that is genuinely gone for good is
    // cleared where the evidence for it is, on the next password sign-in, when re-sealing
    // the protected key fails.
    const available = await this.usesScreenLock() ? await this.canUseScreenLock() : await this.canUseBiometrics();
    if (!available) return { status: 'retry', reason: 'failed' };
    if (generation !== this.generation) return { status: 'retry', reason: 'cancelled' };

    // This read is where the biometric prompt happens: the key requires per-use
    // authentication, so getItemAsync shows the sensor dialog itself and throws whatever
    // the owner did to it. Only a changed enrolment or an undecryptable key destroys the
    // stored session; a cancel, a lockout or a bad read leaves it exactly where it was.
    let raw: string | null;
    try {
      raw = await this.protectedStorage.getItemAsync(BIOMETRIC_SESSION_KEY);
      if (generation !== this.generation) return { status: 'retry', reason: 'cancelled' };
    } catch (error) {
      if ((error as { code?: unknown })?.code === 'storage-failure') {
        await this.invalidate();
        return { status: 'storage-failure' };
      }
      const reason = classifySecureStoreFailure(error);
      if (reason !== 'enrollment-changed') return { status: 'retry', reason };
      await this.invalidate();
      return { status: 'unreadable' };
    }

    // No error and no value proves only that no protected entry is available. Expo returns
    // null both for an absent value and for some invalidated-key paths, so it is not enough
    // evidence to tell the owner their fingerprints changed. Effects remain fail-closed.
    if (!raw) {
      await this.invalidate();
      return { status: 'storage-failure' };
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isStoredSession(parsed)) {
        await this.invalidate();
        return { status: 'storage-failure' };
      }
      // Old entries include accessToken. Normalize every readable entry through the new
      // minimized shape so a legacy token is never handed back to the controller.
      return { status: 'ok', session: toStoredSession(parsed) };
    } catch {
      await this.invalidate();
      return { status: 'storage-failure' };
    }
  }

  async disable(): Promise<void> {
    await this.cancel();
    await this.invalidate();
  }

  async cancel(): Promise<void> {
    this.generation += 1;
    await this.protectedStorage.cancel();
  }

  async isEnabled(): Promise<boolean> {
    return this.readEnabledFlag(false);
  }

  // Same flag, but a storage read that could not be answered assumes fingerprint protection
  // is ON rather than off. Used only where silence on a real enrolment is the dangerous
  // answer - the sign-out warning - never for gating whether to attempt a biometric prompt,
  // where assuming ON when it might be missing would be the wrong direction to fail in.
  async isEnabledOrAssumed(): Promise<boolean> {
    return this.readEnabledFlag(true);
  }

  private async readEnabledFlag(onReadFailure: boolean): Promise<boolean> {
    try {
      return (await this.flagStorage.getItemAsync(BIOMETRIC_ENABLED_KEY)) === 'true';
    } catch {
      return onReadFailure;
    }
  }

  async canUseBiometrics(): Promise<boolean> {
    return this.protectedStorage.canUseBiometrics();
  }

  canUseScreenLock(): Promise<boolean> { return this.protectedStorage.canUseScreenLock(); }

  usesScreenLock(): Promise<boolean> { return this.protectedStorage.usesScreenLock(BIOMETRIC_SESSION_KEY); }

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
    try { await clearLegacyProtectedSession(this.legacyStorage); } catch { /* Disabled entries cannot restore authority. */ }
  }
}

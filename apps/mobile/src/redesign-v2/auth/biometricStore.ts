import { registerMobileServerSessionClear } from '../../services/mobileServerEndpoints';
import type { AuthSession, AuthSessionRefreshContext } from '../../services/veyvizPorts';
import { classifySecureStoreFailure, type UnlockOutcome } from './biometricState';
import {
  createBiometricFlagStorage,
  createProtectedStorage,
  clearLegacyProtectedSession,
  type BiometricFlagStorage,
  type ProtectedStorage,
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

export class BiometricSessionStore {
  private readonly protectedStorage: ProtectedStorage;
  private readonly flagStorage: BiometricFlagStorage;
  private readonly sessions: SessionStateCleaner;
  private readonly releaseServerScope: () => void;
  private generation = 0;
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
  }

  /** Stops this store being cleared when the selected server changes. */
  release() {
    this.releaseServerScope();
  }

  // Unlike invalidate(), a delete that fails is REPORTED, and that refusal is what stops the
  // switch. invalidate() swallows because an already-invalidated keystore key is allowed to
  // refuse deletion and the enrolment is gone either way; here the question is different -
  // if the old server's sealed refresh token is still on this phone, the address must not
  // change. The token goes first so that this method, on its own, leaves the enrolment
  // whole to try again.
  //
  // "On its own" is the honest limit, and it is worth saying out loud. The same switch also
  // signs the owner out, and signing out calls disable() -> invalidate(), which deletes
  // BIOMETRIC_ENABLED_KEY whatever happened in here. So after a switch that was blocked by
  // a refused delete, the sealed token is still on the phone but fingerprint unlock reads
  // as off, and the owner re-enrols after signing in again. Nothing is left readable -
  // read() checks the flag before it touches the protected key - but the enrolment does not
  // in fact survive, and a comment promising it does would be a lie.
  // ponytail: making it survive means a two-phase switch - ask every holder whether it can
  // clear, destroy nothing until all of them have said yes - which is a much bigger change
  // than a blocked switch that costs one re-enrolment is worth.
  private async clearForServerSwitch(): Promise<void> {
    await this.protectedStorage.deleteItemAsync(BIOMETRIC_SESSION_KEY);
    await this.flagStorage.deleteItemAsync(BIOMETRIC_ENABLED_KEY);
  }

  async enable(session: AuthSession): Promise<void> {
    const generation = this.generation;
    if (!isEnrollable(session) || !(await this.canUseBiometrics())) {
      throw new Error('Unable to enable biometric session protection.');
    }
    if (generation !== this.generation) throw { code: 'cancelled', message: 'Protected operation cancelled.' };

    try {
      const serialized = JSON.stringify(toStoredSession(session));
      // SecureStore's JS boundary documents this limit but only warns today. Enforce it
      // before the authenticated write, then rely on the native promise: Android commits
      // the encrypted value synchronously and rejects when commit() fails. Reading it here
      // would raise a second fingerprint prompt immediately after enrolment.
      if (
        !isStoredSession(JSON.parse(serialized)) ||
        utf8ByteLength(serialized) > SECURE_STORE_VALUE_BYTES_LIMIT
      ) {
        throw new Error('Protected session exceeds the secure storage limit.');
      }
      await this.protectedStorage.setItemAsync(BIOMETRIC_SESSION_KEY, serialized);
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
    if (!(await this.canUseBiometrics())) return { status: 'retry', reason: 'failed' };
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

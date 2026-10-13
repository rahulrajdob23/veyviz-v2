import type { CanonicalPin, CanonicalPreferences } from './canonicalModels';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';

export type CanonicalLocalStore = {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem?(key: string): void | Promise<void>;
};

type TenantLocalState = {
  preferences: CanonicalPreferences;
  pins: CanonicalPin[];
};

export class CanonicalDeviceLocalState {
  private readonly memory = new Map<string, string>();

  constructor(private readonly store?: CanonicalLocalStore) {}

  async preferences(tenantId: string, principalId: string) {
    return (await this.read(tenantId, principalId)).preferences;
  }

  async updatePreferences(tenantId: string, principalId: string, input: CanonicalPreferences) {
    const state = await this.read(tenantId, principalId);
    state.preferences = {
      ...state.preferences,
      ...input,
      notificationPrefs: input.notificationPrefs
        ? {
            ...state.preferences.notificationPrefs,
            ...input.notificationPrefs,
          }
        : state.preferences.notificationPrefs,
    };
    await this.write(tenantId, principalId, state);
    return state.preferences;
  }

  async pins(tenantId: string, principalId: string, targetType?: CanonicalPin['targetType']) {
    const pins = (await this.read(tenantId, principalId)).pins;
    return pins
      .filter((pin) => !targetType || pin.targetType === targetType)
      .sort(
        (left, right) =>
          (left.displayOrder ?? Number.MAX_SAFE_INTEGER) -
            (right.displayOrder ?? Number.MAX_SAFE_INTEGER) ||
          left.targetId.localeCompare(right.targetId),
      );
  }

  async upsertPin(tenantId: string, principalId: string, input: CanonicalPin) {
    const state = await this.read(tenantId, principalId);
    const index = state.pins.findIndex(
      (pin) => pin.targetType === input.targetType && pin.targetId === input.targetId,
    );
    if (index >= 0) state.pins[index] = input;
    else state.pins.push(input);
    await this.write(tenantId, principalId, state);
    return input;
  }

  async deletePin(
    tenantId: string,
    principalId: string,
    input: Pick<CanonicalPin, 'targetType' | 'targetId'>,
  ) {
    const state = await this.read(tenantId, principalId);
    state.pins = state.pins.filter(
      (pin) => pin.targetType !== input.targetType || pin.targetId !== input.targetId,
    );
    await this.write(tenantId, principalId, state);
    return { deleted: true };
  }

  private async read(tenantId: string, principalId: string): Promise<TenantLocalState> {
    const key = this.key(tenantId, principalId);
    const serialized =
      (await this.readRaw(key)) ?? (await this.adoptLegacyState(tenantId, principalId, key));
    if (!serialized) return { preferences: {}, pins: [] };
    try {
      const value = JSON.parse(serialized) as Partial<TenantLocalState>;
      return {
        preferences:
          value.preferences && typeof value.preferences === 'object' ? value.preferences : {},
        pins: Array.isArray(value.pins) ? value.pins : [],
      };
    } catch {
      return { preferences: {}, pins: [] };
    }
  }

  // No legacy handling here on purpose: every method that writes reads first, and the read
  // is what adopts an older key, so whatever was under that key is already part of `state`
  // by the time this runs. write() is private and has no other caller.
  private async write(tenantId: string, principalId: string, state: TenantLocalState) {
    await this.writeRaw(this.key(tenantId, principalId), JSON.stringify(state));
  }

  // Moves what an older build wrote onto the key this build uses. It does NOT throw it
  // away: pins are device-local authority, not cache. listPins, upsertPin and deletePin in
  // veyvizPorts are answered out of this store with no network call and no server holds a
  // copy, so deleting a key that this app itself renamed would wipe every pinned camera on
  // every install that upgrades, silently and with nothing to restore from.
  //
  // The old key is removed only after the copy has landed - if the write throws, this
  // throws with it and the old value is still there for the next launch to try again.
  //
  // ponytail: adopted for whichever server is selected at the first read after upgrade.
  // The v2 key predates this phone being able to hold more than one server, so that is the
  // build-time address in every ordinary case; an owner who adds a box and switches to it
  // before ever opening the app on the cloud gets their old pins on the box. Pinning them
  // to the build address instead needs the build address exported from
  // mobileServerEndpoints, which is worth doing only if that ordering ever shows up.
  private async adoptLegacyState(tenantId: string, principalId: string, key: string) {
    // v1 was keyed by business alone. Two people signing in on one phone shared one entry,
    // so it cannot be adopted into an account-scoped key without handing one of them the
    // other's pins. This is the one key that is dropped rather than moved, and dropping it
    // is the safe answer rather than the cheap one.
    await this.removeRaw(`veyviz.mobile.canonical.v1:${tenantId.trim()}`);

    const legacyKey = `veyviz.mobile.canonical.v2:${encodeURIComponent(tenantId.trim())}:${encodeURIComponent(principalId.trim())}`;
    const legacy = await this.readRaw(legacyKey);
    if (legacy) await this.writeRaw(key, legacy);
    await this.removeRaw(legacyKey);
    return legacy;
  }

  private async readRaw(key: string) {
    return this.store ? await this.store.getItem(key) : (this.memory.get(key) ?? null);
  }

  private async writeRaw(key: string, value: string) {
    if (this.store) await this.store.setItem(key, value);
    else this.memory.set(key, value);
  }

  private async removeRaw(key: string) {
    this.memory.delete(key);
    if (this.store?.removeItem) await this.store.removeItem(key);
  }

  // Keyed by the server this came from as well as by the business and the account. The
  // same business carries the SAME tenantId on our cloud and on a box in their own
  // building, so without the address in the key the cloud's cached preferences and pinned
  // cameras were read straight back as the box's the moment the phone was pointed at it.
  //
  // A key rather than a clear registered with mobileServerEndpoints, because a
  // CanonicalLocalStore cannot be enumerated - get, set and remove by exact key is the
  // whole interface - so a clear could only ever drop the keys this launch happened to
  // touch and would miss everything written before the last restart.
  //
  // What sits under these keys is not all cache. Preferences are a copy of what the server
  // owns, but pins are device-local authority - nothing on any server holds them, so the
  // entry under a key is the only copy of them there is. That is why changing this key
  // migrates (adoptLegacyState above) instead of deleting, and why an entry belonging to a
  // server the phone is no longer pointed at is left alone rather than tidied away: it is
  // the owner's pinned cameras for that server, waiting for them to point back at it.
  private key(tenantId: string, principalId: string) {
    return `veyviz.mobile.canonical.v3:${encodeURIComponent(resolveMobileApiBaseUrl())}:${encodeURIComponent(tenantId.trim())}:${encodeURIComponent(principalId.trim())}`;
  }
}

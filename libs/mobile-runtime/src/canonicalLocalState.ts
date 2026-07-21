import type { CanonicalPin, CanonicalPreferences } from './canonicalModels';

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
    await this.retireLegacyState(tenantId);
    const key = this.key(tenantId, principalId);
    const serialized = this.store ? await this.store.getItem(key) : (this.memory.get(key) ?? null);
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

  private async write(tenantId: string, principalId: string, state: TenantLocalState) {
    await this.retireLegacyState(tenantId);
    const key = this.key(tenantId, principalId);
    const serialized = JSON.stringify(state);
    if (this.store) await this.store.setItem(key, serialized);
    else this.memory.set(key, serialized);
  }

  private async retireLegacyState(tenantId: string) {
    const legacyKey = `veyviz.mobile.canonical.v1:${tenantId.trim()}`;
    this.memory.delete(legacyKey);
    if (this.store?.removeItem) await this.store.removeItem(legacyKey);
  }

  private key(tenantId: string, principalId: string) {
    return `veyviz.mobile.canonical.v2:${encodeURIComponent(tenantId.trim())}:${encodeURIComponent(principalId.trim())}`;
  }
}

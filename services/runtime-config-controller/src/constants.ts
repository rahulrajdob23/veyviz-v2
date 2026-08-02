import type { RuntimeConfigMapRef, RuntimeConfigTarget } from '@veyviz/runtime-config';

export const REQUEST_CONFIG_MAP: RuntimeConfigMapRef = {
  name: 'runtime-config-request',
  key: 'request.json',
};

export const STATUS_CONFIG_MAP: RuntimeConfigMapRef = {
  name: 'runtime-config-status',
  key: 'status.json',
};

export const CONTROLLER_VERSION = 'runtime-config-controller-scaffold';

// The one list of render targets the controller accepts. It used to be spelled
// out separately in controller.ts and authority-store.ts, so adding a fourth
// target meant remembering to widen two filters or watching one of them drop it.
export function normalizeTargets(targets: RuntimeConfigTarget[]): RuntimeConfigTarget[] {
  const valid = new Set<RuntimeConfigTarget>(['acl', 'processor', 'transcoder']);
  return Array.from(new Set(targets.filter((target) => valid.has(target))));
}

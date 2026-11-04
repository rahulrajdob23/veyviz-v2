import type { InventoryCamera } from '@veyviz/shared';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

export function inventoryCameraName(
  cameraId: string,
  agentId: string,
  cameras: readonly Pick<InventoryCamera, 'id' | 'cameraId' | 'agentId' | 'name'>[],
  locale: string,
): string {
  const registryCamera = cameras.find((item) => item.id === cameraId);
  const matches = agentId
    ? cameras.filter((item) => item.cameraId === cameraId && item.agentId === agentId)
    : [];
  const camera = registryCamera ?? (matches.length === 1 ? matches[0] : undefined);
  return displayResourceName(camera?.name, 'camera', locale);
}

// Input cameras are already restricted by the inventory owner. Missing parent metadata
// must not discard those rows or create additional camera identities.
export function camerasWithoutVisibleAgent<T extends { agentId: string }>(cameras: readonly T[], agents: readonly { id: string }[]): T[] {
  const visible = new Set(agents.map(agent => agent.id));
  return cameras.filter(camera => !visible.has(camera.agentId));
}

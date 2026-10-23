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

import type { InventoryAgent, InventoryCamera, ZoneRegistryItem } from '@veyviz/shared';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

type ResourceRef = { cameraId: string; agentId?: string; siteId?: string; tenantId?: string };
type CurrentInventory = {
  cameras: readonly (InventoryCamera & { tenantId?: string })[];
  agents: readonly InventoryAgent[];
  zones: readonly ZoneRegistryItem[];
  camerasCurrent: boolean;
  agentsCurrent: boolean;
  zonesCurrent: boolean;
  tenantId?: string;
  locale: string;
};

// Event names are retained observations, not an authority for current resource identity.
export function createCurrentLprResourceResolver(inventory: CurrentInventory) {
  return (ref: ResourceRef) => {
    const cameraRef = ref.cameraId.trim();
    const agentRef = ref.agentId?.trim();
    const siteRef = ref.siteId?.trim();
    const inScope = (camera: CurrentInventory['cameras'][number]) =>
      (!siteRef || camera.site === siteRef) &&
      (!camera.tenantId || !inventory.tenantId || camera.tenantId === inventory.tenantId) &&
      (!ref.tenantId || !camera.tenantId || ref.tenantId === camera.tenantId) &&
      (!ref.tenantId || !inventory.tenantId || ref.tenantId === inventory.tenantId);
    const current = inventory.camerasCurrent && cameraRef ? inventory.cameras : [];
    const canonicalMatches = current.filter((camera) => camera.id === cameraRef);
    // A registered ID never falls through to another camera's local code, including denied IDs.
    const matches = canonicalMatches.length ? canonicalMatches : agentRef
      ? current.filter((camera) => camera.cameraId === cameraRef && camera.agentId === agentRef && inScope(camera))
      : [];
    const candidate = matches.length === 1 ? matches[0] : undefined;
    const camera = candidate?.permitted !== false && candidate && inScope(candidate) ? candidate : undefined;
    const floors = camera && inventory.agentsCurrent
      ? inventory.agents.filter((agent) => agent.id === camera.agentId && agent.siteId === camera.site)
      : [];
    const floor = floors.length === 1 ? floors[0] : undefined;
    // A drawn AI area is not an inventory zone. Follow only the current camera's inventory link.
    const zones = camera?.zoneId && inventory.zonesCurrent
      ? inventory.zones.filter((zone) => zone.id === camera.zoneId && zone.floorId === camera.agentId)
      : [];
    const zone = zones.length === 1 ? zones[0] : undefined;
    return {
      cameraName: displayResourceName(camera?.name, 'camera', inventory.locale),
      floorName: displayResourceName(floor?.name, 'floor', inventory.locale),
      zoneName: displayResourceName(zone?.name, 'zone', inventory.locale),
      isCameraRegistered: Boolean(camera),
      isFloorRegistered: Boolean(floor),
      isZoneRegistered: Boolean(zone),
    };
  };
}

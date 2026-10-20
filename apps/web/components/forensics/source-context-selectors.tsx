'use client';

import { displayResourceName, unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import { useLocale, useTranslations } from 'next-intl';
import { useInventoryCameras, useSites, useZonesRegistry } from '@/hooks/use-mock-data';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export function SourceContextSelectors({ cameraId, setCameraId, zoneId, setZoneId, siteId }: {
  cameraId: string;
  setCameraId: (id: string) => void;
  zoneId: string;
  setZoneId: (id: string) => void;
  siteId: string;
}) {
  const locale = useLocale();
  const t = useTranslations('forensics.workspace');
  const clear = useTranslations('alerts.filters');
  const inventory = useInventoryCameras({ includeLiveStatus: false });
  const registry = useZonesRegistry();
  const siteRegistry = useSites();
  // Failed or cached lookups must not disclose names after access changes.
  const cameras = inventory.loading || inventory.error || inventory.stale ? [] : inventory.cameras.filter(
    (camera) => camera.permitted !== false && (!siteId || camera.site === siteId),
  );
  const sites = siteRegistry.loading || siteRegistry.error || siteRegistry.stale ? [] : siteRegistry.sites;
  const zones = registry.loading || registry.error || registry.stale ? [] : registry.zones.filter(
    (zone) => !siteId || cameras.some((camera) => camera.zoneId === zone.id),
  );
  const siteName = (id: string) => displayResourceName(sites.find((site) => site.id === id)?.name, 'site', locale);
  const cameraAliases = inventory.cameras.filter((camera) => camera.cameraId === cameraId);
  const selectedCamera = inventory.cameras.some((camera) => camera.id === cameraId)
    ? cameras.find((camera) => camera.id === cameraId)
    : cameraAliases.length === 1 ? cameras.find((camera) => camera.id === cameraAliases[0]?.id) : undefined;
  const selectedZone = zones.find((zone) => zone.id === zoneId);
  const cameraLabel = (camera: (typeof cameras)[number]) => [
    displayResourceName(camera.name, 'camera', locale),
    siteName(camera.site),
    camera.floorLabel,
    camera.zoneLabel,
  ].filter(Boolean).join(' · ');
  const zoneLabel = (zone: (typeof zones)[number]) => {
    const camera = cameras.find((entry) => entry.zoneId === zone.id);
    return [displayResourceName(zone.name, 'zone', locale), camera && siteName(camera.site), camera?.floorLabel]
      .filter(Boolean).join(' · ');
  };

  return (
    <div className="grid gap-3 md:grid-cols-3">
      <div className="space-y-2">
        <Label htmlFor="forensics-camera-id">{t('setup.context.camera')}</Label>
        <Select value={cameraId} onValueChange={setCameraId} disabled={inventory.loading || Boolean(inventory.error) || inventory.stale}>
          <SelectTrigger id="forensics-camera-id">
            <SelectValue className="whitespace-pre-wrap" placeholder={inventory.loading ? t('setup.context.loading') : cameras.length ? t('setup.context.selectCamera') : t('setup.context.emptyCameras')}>
              {cameraId ? inventory.loading ? t('setup.context.loading') : selectedCamera ? cameraLabel(selectedCamera) : unavailableLabel('camera', locale) : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {cameraId && !selectedCamera ? <SelectItem value={cameraId} disabled>{unavailableLabel('camera', locale)}</SelectItem> : null}
            {cameras.map((camera) => (
              <SelectItem key={camera.id} value={selectedCamera?.id === camera.id ? cameraId : camera.id}>
                <span className="whitespace-pre-wrap">{cameraLabel(camera)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {cameraId ? <Button type="button" variant="ghost" size="sm" aria-label={`${clear('clear')} ${t('setup.context.camera')}`} onClick={() => setCameraId('')}>{clear('clear')}</Button> : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor="forensics-zone-id">{t('setup.context.inventoryZone')}</Label>
        <Select value={zoneId} onValueChange={setZoneId} disabled={registry.loading || Boolean(registry.error) || registry.stale}>
          <SelectTrigger id="forensics-zone-id">
            <SelectValue className="whitespace-pre-wrap" placeholder={registry.loading ? t('setup.context.loading') : zones.length ? t('setup.context.selectZone') : t('setup.context.emptyZones')}>
              {zoneId ? registry.loading ? t('setup.context.loading') : selectedZone ? zoneLabel(selectedZone) : unavailableLabel('zone', locale) : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {zoneId && !selectedZone ? <SelectItem value={zoneId} disabled>{unavailableLabel('zone', locale)}</SelectItem> : null}
            {zones.map((zone) => <SelectItem key={zone.id} value={zone.id}><span className="whitespace-pre-wrap">{zoneLabel(zone)}</span></SelectItem>)}
          </SelectContent>
        </Select>
        {zoneId ? <Button type="button" variant="ghost" size="sm" aria-label={`${clear('clear')} ${t('setup.context.inventoryZone')}`} onClick={() => setZoneId('')}>{clear('clear')}</Button> : null}
      </div>
      <div className="space-y-2">
        <Label htmlFor="forensics-site-id">{t('fields.site')}</Label>
        <p id="forensics-site-id" className="whitespace-pre-wrap text-sm">{siteId ? siteRegistry.loading ? t('setup.context.loading') : siteName(siteId) : t('setup.context.allSites')}</p>
      </div>
    </div>
  );
}

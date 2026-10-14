'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import type { AlertTypeScope } from '@veyviz/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';

type TranslateFn = (key: string, values?: Record<string, string | number | Date>) => string;

export type AlertScopeSiteOption = { id: string; name: string };
export type AlertScopeAgentOption = { id: string; name: string; siteId: string };
export type AlertScopeCameraOption = {
  id: string;
  name: string;
  agentId?: string;
  floorId?: string;
  zoneId?: string;
  site?: string;
  siteId?: string;
  cameraId?: string;
};

type AlertScopePickerProps = {
  scope?: AlertTypeScope;
  onChange: (scope?: AlertTypeScope) => void;
  sites: AlertScopeSiteOption[];
  agents: AlertScopeAgentOption[];
  cameras: AlertScopeCameraOption[];
  label?: string;
  helper?: string;
  disabled?: boolean;
  testId?: string;
};

export function summarizeAlertScope(scope: AlertTypeScope | undefined, t: TranslateFn) {
  if (
    !scope ||
    (!scope.siteIds?.length &&
      !scope.agentIds?.length &&
      !scope.floorIds?.length &&
      !scope.zoneIds?.length &&
      !scope.cameraIds?.length)
  ) {
    return t('scopeSummary.all');
  }

  const parts: string[] = [];
  if (scope.siteIds?.length) {
    parts.push(t('scopeSummary.sites', { count: scope.siteIds.length }));
  }
  if (scope.agentIds?.length || scope.floorIds?.length) {
    parts.push(
      t('scopeSummary.floors', { count: scope.agentIds?.length ?? scope.floorIds?.length ?? 0 }),
    );
  }
  if (scope.zoneIds?.length) {
    parts.push(t('scopeSummary.zones', { count: scope.zoneIds.length }));
  }
  if (scope.cameraIds?.length) {
    parts.push(t('scopeSummary.cameras', { count: scope.cameraIds.length }));
  }
  return parts.join(' | ');
}

function normalizeScope(scope: AlertTypeScope | undefined): AlertTypeScope | undefined {
  if (!scope) return undefined;
  const next: AlertTypeScope = {};
  if (scope.siteIds?.length) next.siteIds = Array.from(new Set(scope.siteIds));
  const floorIds = scope.agentIds?.length ? scope.agentIds : scope.floorIds;
  if (floorIds?.length) next.agentIds = Array.from(new Set(floorIds));
  if (scope.zoneIds?.length) next.zoneIds = Array.from(new Set(scope.zoneIds));
  if (scope.cameraIds?.length) next.cameraIds = Array.from(new Set(scope.cameraIds));
  return Object.keys(next).length ? next : undefined;
}

function cameraAgentId(camera: AlertScopeCameraOption) {
  return camera.agentId?.trim() || camera.floorId?.trim() || '';
}

function cameraSiteId(camera: AlertScopeCameraOption) {
  return camera.site?.trim() || camera.siteId?.trim() || '';
}

export function cameraIdentity(camera: AlertScopeCameraOption) {
  return camera.id.trim();
}

// The supplied inventory is tenant-scoped. A legacy cameraId is only safe to
// migrate when its saved hierarchy identifies exactly one registry row.
export function resolveAlertScopeCameraIds(
  scope: AlertTypeScope | undefined,
  cameras: AlertScopeCameraOption[],
) {
  if (!scope?.cameraIds?.length) return { scope, unresolved: false };
  let unresolved = false;
  const ids = scope.cameraIds.map((id) => {
    const exact = cameras.filter((camera) => cameraIdentity(camera) === id);
    const candidates = exact.length ? exact : cameras.filter((camera) => camera.cameraId?.trim() === id);
    const matches = candidates.filter((camera) =>
      scopeAllowsCamera(camera, new Set(scope.siteIds ?? []),
        new Set(scope.agentIds ?? scope.floorIds ?? []), new Set(scope.zoneIds ?? [])),
    );
    const identities = new Set(matches.map(cameraIdentity).filter(Boolean));
    if (identities.size === 1) return [...identities][0];
    unresolved = true;
    return id; // Keep the restriction; removing it would broaden the scope.
  });
  return { scope: { ...scope, cameraIds: [...new Set(ids)] }, unresolved };
}

function scopeAllowsCamera(
  camera: AlertScopeCameraOption,
  selectedSites: Set<string>,
  selectedFloors: Set<string>,
  selectedZones: Set<string>,
) {
  const siteId = cameraSiteId(camera);
  const agentId = cameraAgentId(camera);
  return (
    (!selectedSites.size || selectedSites.has(siteId)) &&
    (!selectedFloors.size || selectedFloors.has(agentId)) &&
    (!selectedZones.size || (camera.zoneId ? selectedZones.has(camera.zoneId) : false))
  );
}

function pruneScopeToHierarchy(
  scope: AlertTypeScope | undefined,
  agents: AlertScopeAgentOption[],
  cameras: AlertScopeCameraOption[],
) {
  const resolved = resolveAlertScopeCameraIds(scope, cameras);
  const normalized = normalizeScope(resolved.scope);
  if (!normalized) return undefined;
  if (resolved.unresolved) return normalized;

  const selectedSites = new Set(normalized.siteIds ?? []);

  const floors = selectedSites.size
    ? (normalized.agentIds ?? []).filter((floorId) =>
        agents.some((agent) => agent.id === floorId && selectedSites.has(agent.siteId)),
      )
    : normalized.agentIds;
  const allowedFloors = new Set(floors ?? []);

  const zones =
    selectedSites.size || allowedFloors.size
      ? (normalized.zoneIds ?? []).filter((zoneId) =>
          cameras.some((camera) => {
            const siteId = cameraSiteId(camera);
            const agentId = cameraAgentId(camera);
            return (
              camera.zoneId === zoneId &&
              (!selectedSites.size || selectedSites.has(siteId)) &&
              (!allowedFloors.size || allowedFloors.has(agentId))
            );
          }),
        )
      : normalized.zoneIds;
  const allowedZones = new Set(zones ?? []);

  const camerasInScope =
    selectedSites.size || allowedFloors.size || allowedZones.size
      ? (normalized.cameraIds ?? []).filter((cameraId) => {
          const camera = cameras.find((candidate) => cameraIdentity(candidate) === cameraId);
          return camera
            ? scopeAllowsCamera(camera, selectedSites, allowedFloors, allowedZones)
            : true; // An unresolved legacy restriction must not become all cameras.
        })
      : normalized.cameraIds;

  return normalizeScope({
    siteIds: normalized.siteIds,
    agentIds: floors,
    zoneIds: zones,
    cameraIds: camerasInScope,
  });
}

export function AlertScopePicker({
  scope,
  onChange,
  sites,
  agents,
  cameras,
  label,
  helper,
  disabled = false,
  testId,
}: AlertScopePickerProps) {
  const t = useTranslations('settings.scopeWizard');
  const [open, setOpen] = React.useState(false);
  const [tempScope, setTempScope] = React.useState<AlertTypeScope | undefined>(scope);

  React.useEffect(() => {
    setTempScope(scope);
  }, [open, scope]);

  const selectedSites = tempScope?.siteIds ?? [];
  const selectedFloors = tempScope?.agentIds ?? tempScope?.floorIds ?? [];
  const selectedZones = tempScope?.zoneIds ?? [];
  const resolvedCameraScope = resolveAlertScopeCameraIds(tempScope, cameras);
  const selectedCameras = resolvedCameraScope.scope?.cameraIds ?? [];

  const siteOptions = sites.map((site) => ({ id: site.id, label: site.name || site.id }));
  const floorOptions = agents
    .filter((agent) => !selectedSites.length || selectedSites.includes(agent.siteId))
    .map((agent) => ({
      id: agent.id,
      label: agent.name || agent.id,
      meta: sites.find((site) => site.id === agent.siteId)?.name ?? agent.siteId,
    }));
  const zoneOptions = Array.from(
    new Map(
      cameras
        .filter((camera) => camera.zoneId)
        .filter((camera) => {
          const siteId = cameraSiteId(camera);
          const agentId = cameraAgentId(camera);
          return (
            (!selectedSites.length || selectedSites.includes(siteId)) &&
            (!selectedFloors.length || selectedFloors.includes(agentId))
          );
        })
        .map((camera) => [
          camera.zoneId ?? '',
          {
            id: camera.zoneId ?? '',
            label:
              camera.zoneId?.split('-').slice(1).join(' ') || camera.zoneId || t('zoneFallback'),
            meta: `${cameraAgentId(camera)}${cameraSiteId(camera) ? ` / ${cameraSiteId(camera)}` : ''}`,
          },
        ]),
    ).values(),
  );
  const cameraOptions = cameras
    .filter((camera) => {
      const siteId = cameraSiteId(camera);
      const agentId = cameraAgentId(camera);
      return (
        (!selectedSites.length || selectedSites.includes(siteId)) &&
        (!selectedFloors.length || selectedFloors.includes(agentId)) &&
        (!selectedZones.length || (camera.zoneId && selectedZones.includes(camera.zoneId)))
      );
    })
    .map((camera) => ({
      id: cameraIdentity(camera),
      label: camera.name || cameraIdentity(camera),
      meta: `${cameraAgentId(camera)}${camera.zoneId ? ` / ${camera.zoneId}` : ''}`,
    }));

  const replaceIds = React.useCallback(
    (key: keyof AlertTypeScope, values: string[] | undefined) => {
      setTempScope((prev) =>
        pruneScopeToHierarchy(
          { ...(prev ?? {}), [key]: values?.length ? values : undefined },
          agents,
          cameras,
        ),
      );
    },
    [agents, cameras],
  );

  const toggleIds = React.useCallback(
    (key: keyof AlertTypeScope, value: string) => {
      setTempScope((prev) => {
        const currentScope = resolveAlertScopeCameraIds(prev, cameras).scope;
        const current = new Set(((currentScope?.[key] as string[] | undefined) ?? []).filter(Boolean));
        if (current.has(value)) current.delete(value);
        else current.add(value);
        return pruneScopeToHierarchy(
          { ...(currentScope ?? {}), [key]: Array.from(current) },
          agents,
          cameras,
        );
      });
    },
    [agents, cameras],
  );

  const clearAll = React.useCallback(() => setTempScope(undefined), []);
  const summary = summarizeAlertScope(scope, t);

  const saveScope = () => {
    if (resolvedCameraScope.unresolved) return;
    onChange(pruneScopeToHierarchy(tempScope, agents, cameras));
    setOpen(false);
  };

  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <Label>{label ?? t('scope')}</Label>
        <span className="text-muted-foreground text-xs">{summary}</span>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={disabled}>
            {t('editScope')}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t('dialogTitle')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{t('sites')}</span>
                <Button size="sm" variant="ghost" onClick={clearAll}>
                  {t('clear')}
                </Button>
              </div>
              <div className="border-border/60 max-h-44 space-y-2 overflow-y-auto rounded-md border p-2">
                <ScopeRow
                  label={t('allSites')}
                  checked={!selectedSites.length}
                  onClick={clearAll}
                  type="radio"
                  name="sites"
                />
                {siteOptions.map((option) => (
                  <ScopeRow
                    key={option.id}
                    label={option.label}
                    checked={selectedSites.includes(option.id)}
                    onClick={() => toggleIds('siteIds', option.id)}
                    type="checkbox"
                    name="sites"
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-semibold">{t('floors')}</span>
              <div className="border-border/60 max-h-44 space-y-2 overflow-y-auto rounded-md border p-2">
                <ScopeRow
                  label={t('allFloors')}
                  checked={!selectedFloors.length}
                  onClick={() => replaceIds('agentIds', undefined)}
                  type="radio"
                  name="floors"
                />
                {(selectedSites.length ? floorOptions : []).map((option) => (
                  <ScopeRow
                    key={option.id}
                    label={option.label}
                    meta={option.meta}
                    checked={selectedFloors.includes(option.id)}
                    onClick={() => toggleIds('agentIds', option.id)}
                    type="checkbox"
                    name="floors"
                  />
                ))}
                {!selectedSites.length ? (
                  <p className="text-muted-foreground text-xs">{t('selectSiteFirst')}</p>
                ) : null}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-semibold">{t('zones')}</span>
              <div className="border-border/60 max-h-44 space-y-2 overflow-y-auto rounded-md border p-2">
                <ScopeRow
                  label={t('allZones')}
                  checked={!selectedZones.length}
                  onClick={() => replaceIds('zoneIds', undefined)}
                  type="radio"
                  name="zones"
                />
                {(selectedFloors.length ? zoneOptions : []).map((option) => (
                  <ScopeRow
                    key={option.id}
                    label={option.label}
                    meta={option.meta}
                    checked={selectedZones.includes(option.id)}
                    onClick={() => toggleIds('zoneIds', option.id)}
                    type="checkbox"
                    name="zones"
                  />
                ))}
                {!selectedFloors.length ? (
                  <p className="text-muted-foreground text-xs">{t('selectFloorFirst')}</p>
                ) : null}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-sm font-semibold">{t('cameras')}</span>
              <div className="border-border/60 max-h-44 space-y-2 overflow-y-auto rounded-md border p-2">
                <ScopeRow
                  label={t('allCameras')}
                  checked={!selectedCameras.length}
                  onClick={() => replaceIds('cameraIds', undefined)}
                  type="radio"
                  name="cameras"
                />
                {(selectedFloors.length ? cameraOptions : []).map((option) => (
                  <ScopeRow
                    key={option.id}
                    label={option.label}
                    meta={option.meta}
                    checked={selectedCameras.includes(option.id)}
                    onClick={() => toggleIds('cameraIds', option.id)}
                    type="checkbox"
                    name="cameras"
                  />
                ))}
                {!selectedFloors.length ? (
                  <p className="text-muted-foreground text-xs">{t('selectFloorsZonesFirst')}</p>
                ) : null}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="button" onClick={saveScope} disabled={resolvedCameraScope.unresolved}>
              {t('saveScope')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <p className="text-muted-foreground text-xs">{helper ?? t('helper')}</p>
    </div>
  );
}

function ScopeRow({
  label,
  meta,
  checked,
  onClick,
  type,
  name,
}: {
  label: string;
  meta?: string;
  checked: boolean;
  onClick: () => void;
  type: 'radio' | 'checkbox';
  name: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition ${
        checked ? 'border-primary bg-primary/10' : 'border-border/60 hover:border-border'
      }`}
    >
      <input type={type} name={name} checked={checked} readOnly className="h-4 w-4" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{label}</span>
        {meta ? <span className="text-muted-foreground block truncate text-xs">{meta}</span> : null}
      </span>
    </button>
  );
}

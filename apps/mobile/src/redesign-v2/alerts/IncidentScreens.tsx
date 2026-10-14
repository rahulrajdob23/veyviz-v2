import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { MobileIncidentQuery } from '../../services/veyvizPorts';
import { AppShell, LoadMoreFooter, ResourceBoundary, SecondaryButton, TextField } from '../design-system/components';
import { useServices } from '../state/ServicesContext';
import { useResource } from '../state/useResource';
import { useScope } from '../state/ScopeContext';
import { readString } from '../state/records';
import { usePagedVisits } from '../insights/usePagedVisits';
import { useTheme } from '../design-system/theme';
import { INCIDENT_EVIDENCE_HINT, projectIncident } from './incidentProjection';
import { AlertCard } from './components/AlertCard';
import { AlertChipRail } from './components/AlertChipRail';
import { AlertFilterSheet } from './components/AlertFilterSheet';
import type { Dispatch, SetStateAction } from 'react';
import { buildSeverityChips, NO_ALERT_FACETS, NO_ALERT_FILTERS, type AlertFilterState } from './alertFilters';
import { humanizeKey } from './alertProjection';

export type IncidentListParams = { view: 'incidents'; windowIntent?: 'today' | 'absolute'; entryRevision?: number; from?: number; to?: number; timeBasis?: 'detection_event_time' | 'last_seen'; status?: 'active'; siteId?: string; cameraId?: string; returnTab?: 'Home' };

export type SharedIncidentFilters = { filters: AlertFilterState; setFilters: Dispatch<SetStateAction<AlertFilterState>>; search: string; setSearch: (value: string) => void; querySearch: string; siteId?: string; applyPlaceFilters?: (next: Pick<AlertFilterState, 'siteId' | 'zoneId'>, siteIntent: 'default' | 'explicit') => void };

export function IncidentListScreen({ params, onOpen, onBack, onOpenRaw, onClearCamera, shared }: { params: IncidentListParams; onOpen: (incidentId: string) => void; onBack?: () => void; onOpenRaw?: () => void; onClearCamera?: () => void; shared?: SharedIncidentFilters }) {
  const services = useServices();
  const theme = useTheme();
  const { scope } = useScope();
  const [localFilters, setLocalFilters] = useState<AlertFilterState>(NO_ALERT_FILTERS);
  const filters = shared?.filters ?? localFilters;
  const setFilters = shared?.setFilters ?? setLocalFilters;
  const [filterOpen, setFilterOpen] = useState(false);
  const [localSearch, setLocalSearch] = useState('');
  const search = shared?.search ?? localSearch;
  const setSearch = shared?.setSearch ?? setLocalSearch;
  const [localQuerySearch, setQuerySearch] = useState('');
  const querySearch = shared?.querySearch ?? localQuerySearch;
  useEffect(() => { const timer = setTimeout(() => setQuerySearch(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const siteId = shared ? shared.siteId : filters.siteId ?? params.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);
  const [cameraScope, setCameraScope] = useState({ cameraId: params.cameraId, siteId, cleared: false });
  const effectiveCameraScope = cameraScope.cameraId !== params.cameraId ? { cameraId: params.cameraId, siteId, cleared: false } : !cameraScope.cleared && cameraScope.siteId !== siteId ? { ...cameraScope, cleared: true } : cameraScope;
  if (effectiveCameraScope !== cameraScope) setCameraScope(effectiveCameraScope);
  const cameraId = effectiveCameraScope.cleared ? undefined : params.cameraId?.trim() || undefined;
  const severity = filters.severity === 'all' ? undefined : filters.severity;
  const category = filters.category ?? undefined;
  const zoneId = filters.zoneId ?? undefined;
  const fetchPage = useCallback((page: number) => services.api.listIncidents(services.session, { siteId, cameraId, zoneId, severity, category, search: querySearch || undefined, from: params.from, to: params.to, timeBasis: params.timeBasis, status: params.status, page } satisfies MobileIncidentQuery), [services, siteId, cameraId, zoneId, severity, category, querySearch, params.from, params.to, params.timeBasis, params.status]);
  const state = usePagedVisits(JSON.stringify([siteId, cameraId, zoneId, severity, category, querySearch, params.from, params.to, params.status, params.timeBasis]), fetchPage);
  const categories = useMemo(() => Array.from(new Set([category, ...(state.data ?? []).map(row => readString(row, 'category'))].filter((key): key is string => Boolean(key)))), [state.data, category]);
  const windowed = typeof params.from === 'number' || typeof params.to === 'number';
  const filtered = Boolean(severity || category || zoneId || cameraId || search.trim());
  const emptyTitle = filtered ? 'No incidents match your filters' : state.total !== 0 ? 'No incidents to show' : windowed ? params.windowIntent === 'today' ? params.status === 'active' ? 'No open incidents today' : 'No incidents today' : params.status === 'active' ? 'No open incidents in this time range' : 'No incidents in this time range' : params.status === 'active' ? 'No open incidents' : 'No incidents';
  const emptyBody = filtered ? 'No incidents match your filters. Try changing or clearing them.' : state.total !== 0 ? 'There are no incidents to show for this view.' : windowed ? params.windowIntent === 'today' ? `There are no ${params.status === 'active' ? 'open incidents' : 'incidents'} today ${siteId ? 'for this site' : 'across your sites'}.` : `There are no ${params.status === 'active' ? 'open incidents' : 'incidents'} in the selected time range.` : `There are no ${params.status === 'active' ? 'open incidents' : 'incidents'} ${siteId ? 'for this site' : 'across your sites'}.`;
  const siteLabel = siteId ? `Site: ${services.sites.find(site => site.id === siteId)?.name?.trim() || 'Selected site'}` : 'All sites';
  return <AppShell title={windowed ? params.windowIntent === 'today' ? params.status === 'active' ? 'Open incidents today' : 'Incidents today' : params.status === 'active' ? 'Open incidents in this time range' : 'Incidents in this time range' : 'Alerts'} onBack={onBack}>
    <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
      {windowed ? <Text style={{ color: theme.color.text2 }}>{siteLabel}</Text> : null}
      <Text style={{ color: theme.color.text2 }}>{windowed ? `Grouped incidents · detection time · ${params.from === undefined ? 'No start specified' : new Date(params.from).toLocaleString()} – ${params.to === undefined ? 'No end specified' : new Date(params.to).toLocaleString()}` : 'Grouped incidents · All time · All statuses'}</Text>
      <Text style={{ color: theme.color.text2 }}>{state.total === null ? 'Incident total unavailable' : `${state.total} grouped incidents match this view`}</Text>
      {cameraId ? <View><Text style={{ color: theme.color.text2 }}>Showing incidents from {services.names.camera.get(cameraId) ?? 'one camera'} only.</Text><SecondaryButton label="Show all incidents" onPress={onClearCamera ?? (() => {})} /></View> : null}
      <TextField label="Search incidents" value={search} onChangeText={setSearch} />
      <AlertChipRail accessibilityLabel="Incident severity" chips={buildSeverityChips(NO_ALERT_FACETS, filters.severity)} onSelect={value => setFilters(current => ({ ...current, severity: value ?? 'all' }))} />
      {categories.length > 0 ? <View><Text style={{ color: theme.color.text2 }}>Categories seen in loaded incidents · filters search all incidents</Text><AlertChipRail accessibilityLabel="Incident category" chips={[{ key: null, label: 'All', count: null, selected: !category, tone: 'primary' }, ...categories.map(key => ({ key, label: humanizeKey(key), count: null, selected: key === category, tone: 'primary' as const }))]} onSelect={value => setFilters(current => ({ ...current, category: value }))} /></View> : null}
      <SecondaryButton label="Filter incidents" onPress={() => setFilterOpen(true)} />
      <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle={emptyTitle} emptyBody={emptyBody}>
        {rows => <View style={{ gap: theme.spacing.sm }}>{rows.map(incident => {
          const projected = projectIncident(incident, services.names);
          return projected ? <AlertCard key={incident.incidentId} alert={projected.alert} incident={projected} onPress={() => onOpen(incident.incidentId)} /> : null;
        })}</View>}
      </ResourceBoundary>
      <LoadMoreFooter hasMore={state.hasMore} moreFailed={state.moreFailed} loading={state.refreshing} label="Show older incidents" failureMessage="Older incidents could not be loaded." onPress={state.loadMore} />
      {onOpenRaw ? <SecondaryButton label="View raw alert events" onPress={onOpenRaw} /> : null}
    </ScrollView>
    <AlertFilterSheet filters={filters} onApplyWithIntent={shared?.applyPlaceFilters ? (next, intent) => { shared.applyPlaceFilters!(next, intent); setFilterOpen(false); } : undefined} onApply={next => { setFilters(current => ({ ...current, ...next, zoneId: next.siteId === current.siteId ? next.zoneId : null })); setFilterOpen(false); }} onClose={() => setFilterOpen(false)} sites={services.sites} zones={Array.from(services.names.zone, ([id, name]) => ({ id, name }))} visible={filterOpen} />
  </AppShell>;
}

export function IncidentDetailScreen({ incidentId, onBack, onOpenEvent }: { incidentId: string; onBack: () => void; onOpenEvent: (alertId: string) => void }) {
  const services = useServices();
  const theme = useTheme();
  const loader = useCallback((signal: AbortSignal) => services.api.getIncident(services.session, incidentId, signal), [services, incidentId]);
  const state = useResource(loader, { key: incidentId });
  return <AppShell title="Incident" onBack={onBack}><ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
    <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle="Incident unavailable" emptyBody="This incident is outside the available scope.">
      {incident => {
        const projected = projectIncident(incident, services.names);
        return <View style={{ gap: theme.spacing.md }}>
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.section }}>{projected?.alert.title ?? 'Something needs review'}</Text>
        <Text style={{ color: theme.color.text2 }}>{projected?.timeRange ?? 'Incident time unavailable'}</Text>
        <Text style={{ color: theme.color.text2 }}>{typeof incident.detectionCount === 'number' ? `${incident.detectionCount} ${incident.detectionCount === 1 ? 'detection' : 'detections'}` : 'Detection count unavailable'}</Text>
        <Text style={{ color: theme.color.text2 }}>{INCIDENT_EVIDENCE_HINT}</Text>
        {incident.sourceEvents.map((event, index) => <SecondaryButton key={event.id} label={index === 0 ? 'Open detection' : `Open detection ${index + 1}`} onPress={() => onOpenEvent(event.id)} />)}
      </View>; }}
    </ResourceBoundary>
  </ScrollView></AppShell>;
}

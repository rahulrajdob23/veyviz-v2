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
import { buildSeverityChips, NO_ALERT_FACETS, NO_ALERT_FILTERS, type AlertFilterState } from './alertFilters';
import { humanizeKey } from './alertProjection';

export type IncidentListParams = { view: 'incidents'; from?: number; to?: number; timeBasis?: 'detection_event_time' | 'last_seen'; status?: 'active'; siteId?: string; cameraId?: string; returnTab?: 'Home' };

export function IncidentListScreen({ params, onOpen, onBack, onOpenRaw, onClearCamera }: { params: IncidentListParams; onOpen: (incidentId: string) => void; onBack?: () => void; onOpenRaw?: () => void; onClearCamera?: () => void }) {
  const services = useServices();
  const theme = useTheme();
  const { scope } = useScope();
  const [filters, setFilters] = useState<AlertFilterState>(NO_ALERT_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [querySearch, setQuerySearch] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQuerySearch(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const siteId = filters.siteId ?? params.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);
  const cameraId = params.cameraId?.trim() || undefined;
  const severity = filters.severity === 'all' ? undefined : filters.severity;
  const category = filters.category ?? undefined;
  const zoneId = filters.zoneId ?? undefined;
  const fetchPage = useCallback((page: number) => services.api.listIncidents(services.session, { siteId, cameraId, zoneId, severity, category, search: querySearch || undefined, from: params.from, to: params.to, timeBasis: params.timeBasis, status: params.status, page } satisfies MobileIncidentQuery), [services, siteId, cameraId, zoneId, severity, category, querySearch, params.from, params.to, params.timeBasis, params.status]);
  const state = usePagedVisits(JSON.stringify([siteId, cameraId, zoneId, severity, category, querySearch, params.from, params.to, params.status, params.timeBasis]), fetchPage);
  const categories = useMemo(() => Array.from(new Set([category, ...(state.data ?? []).map(row => readString(row, 'category'))].filter((key): key is string => Boolean(key)))), [state.data, category]);
  const windowed = typeof params.from === 'number' && typeof params.to === 'number';
  const siteLabel = siteId ? `Site: ${services.sites.find(site => site.id === siteId)?.name?.trim() || 'Selected site'}` : 'All sites';
  return <AppShell title={windowed ? params.status === 'active' ? 'Open incidents today' : 'Incidents today' : 'Alerts'} onBack={onBack}>
    <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
      {windowed ? <Text style={{ color: theme.color.text2 }}>{siteLabel}</Text> : null}
      <Text style={{ color: theme.color.text2 }}>{windowed ? `Grouped incidents · detection time · ${new Date(params.from!).toLocaleString()} – ${new Date(params.to!).toLocaleString()}` : 'Grouped incidents · All time · All statuses'}</Text>
      <Text style={{ color: theme.color.text2 }}>{state.total === null ? 'Incident total unavailable' : `${state.total} grouped incidents match this view`}</Text>
      {cameraId ? <View><Text style={{ color: theme.color.text2 }}>Showing incidents from {services.names.camera.get(cameraId) ?? 'one camera'} only.</Text><SecondaryButton label="Show all incidents" onPress={onClearCamera ?? (() => {})} /></View> : null}
      <TextField label="Search incidents" value={search} onChangeText={setSearch} />
      <AlertChipRail accessibilityLabel="Incident severity" chips={buildSeverityChips(NO_ALERT_FACETS, filters.severity)} onSelect={value => setFilters(current => ({ ...current, severity: value ?? 'all' }))} />
      {categories.length > 0 ? <View><Text style={{ color: theme.color.text2 }}>Categories seen in loaded incidents · filters search all incidents</Text><AlertChipRail accessibilityLabel="Incident category" chips={[{ key: null, label: 'All', count: null, selected: !category, tone: 'primary' }, ...categories.map(key => ({ key, label: humanizeKey(key), count: null, selected: key === category, tone: 'primary' as const }))]} onSelect={value => setFilters(current => ({ ...current, category: value }))} /></View> : null}
      <SecondaryButton label="Filter incidents" onPress={() => setFilterOpen(true)} />
      <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle="No matching incidents" emptyBody={windowed ? 'No grouped incidents match this scope and detection-time window.' : 'No grouped incidents match this view.'}>
        {rows => <View style={{ gap: theme.spacing.sm }}>{rows.map(incident => {
          const projected = projectIncident(incident, services.names);
          return projected ? <AlertCard key={incident.incidentId} alert={projected.alert} incident={projected} onPress={() => onOpen(incident.incidentId)} /> : null;
        })}</View>}
      </ResourceBoundary>
      <LoadMoreFooter hasMore={state.hasMore} moreFailed={state.moreFailed} loading={state.refreshing} label="Show older incidents" failureMessage="Older incidents could not be loaded." onPress={state.loadMore} />
      {onOpenRaw ? <SecondaryButton label="View raw alert events" onPress={onOpenRaw} /> : null}
    </ScrollView>
    <AlertFilterSheet filters={filters} onApply={next => { setFilters(current => ({ ...current, ...next })); setFilterOpen(false); }} onClose={() => setFilterOpen(false)} sites={services.sites} zones={Array.from(services.names.zone, ([id, name]) => ({ id, name }))} visible={filterOpen} />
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

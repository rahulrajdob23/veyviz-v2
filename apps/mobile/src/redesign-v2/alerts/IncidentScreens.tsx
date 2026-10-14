import React, { useCallback } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { MobileIncidentQuery } from '../../services/veyvizPorts';
import { AppShell, LoadMoreFooter, ResourceBoundary, SecondaryButton } from '../design-system/components';
import { useServices } from '../state/ServicesContext';
import { useResource } from '../state/useResource';
import { useScope } from '../state/ScopeContext';
import { readString } from '../state/records';
import { usePagedVisits } from '../insights/usePagedVisits';
import { useTheme } from '../design-system/theme';
import { humanizeAlertTitle, projectAlert, formatOccurredAt } from './alertProjection';
import { AlertCard } from './components/AlertCard';

export type IncidentListParams = { view: 'incidents'; from: number; to: number; timeBasis: 'detection_event_time'; status?: 'active'; siteId?: string; returnTab?: 'Home' };

export function IncidentListScreen({ params, onOpen, onBack }: { params: IncidentListParams; onOpen: (incidentId: string) => void; onBack: () => void }) {
  const services = useServices();
  const theme = useTheme();
  const { scope } = useScope();
  const siteId = params.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);
  const fetchPage = useCallback((page: number) => services.api.listIncidents(services.session, { siteId, from: params.from, to: params.to, status: params.status, page } satisfies MobileIncidentQuery), [services, siteId, params.from, params.to, params.status]);
  const state = usePagedVisits(JSON.stringify([siteId, params.from, params.to, params.status, params.timeBasis]), fetchPage);
  return <AppShell title={params.status === 'active' ? 'Open incidents today' : 'Incidents today'} onBack={onBack}>
    <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
      <Text style={{ color: theme.color.text2 }}>Grouped incidents · detection time · {new Date(params.from).toLocaleString()} – {new Date(params.to).toLocaleString()}</Text>
      <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle="No incidents in this window" emptyBody="No grouped incidents match this scope and detection-time window.">
        {rows => <View style={{ gap: theme.spacing.sm }}>{rows.map(incident => {
          const card = projectAlert(incident, services.names);
          return card ? <AlertCard key={incident.incidentId} alert={card} onPress={() => onOpen(incident.incidentId)} /> : null;
        })}</View>}
      </ResourceBoundary>
      <LoadMoreFooter hasMore={state.hasMore} moreFailed={state.moreFailed} loading={state.refreshing} label="Show older incidents" failureMessage="Older incidents could not be loaded." onPress={state.loadMore} />
    </ScrollView>
  </AppShell>;
}

export function IncidentDetailScreen({ incidentId, onBack, onOpenEvent }: { incidentId: string; onBack: () => void; onOpenEvent: (alertId: string) => void }) {
  const services = useServices();
  const theme = useTheme();
  const loader = useCallback((signal: AbortSignal) => services.api.getIncident(services.session, incidentId, signal), [services, incidentId]);
  const state = useResource(loader, { key: incidentId });
  return <AppShell title="Incident" onBack={onBack}><ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
    <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle="Incident unavailable" emptyBody="This incident is outside the available scope.">
      {incident => <View style={{ gap: theme.spacing.md }}>
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.section }}>{humanizeAlertTitle(readString(incident, 'title'))}</Text>
        <Text style={{ color: theme.color.text2 }}>{formatOccurredAt(incident.occurredAt ?? null)}</Text>
        <Text style={{ color: theme.color.text2 }}>{typeof incident.detectionCount === 'number' ? `${incident.detectionCount} detections` : 'Detection count unavailable'}</Text>
        {incident.sourceEvents.map(event => <SecondaryButton key={event.id} label="Open detection and evidence" onPress={() => onOpenEvent(event.id)} />)}
      </View>}
    </ResourceBoundary>
  </ScrollView></AppShell>;
}

import { useAppLanguage } from '../i18n';
import { useTranslation } from 'react-i18next';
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
import { humanizeKey, resolveAlertSearchTypeAliases } from './alertProjection';
import { projectPolicyResults } from './policyResultProjection';

export type IncidentListParams = { view: 'incidents'; windowIntent?: 'today' | 'absolute'; entryRevision?: number; from?: number; to?: number; timeBasis?: 'detection_event_time' | 'last_seen'; status?: 'active'; siteId?: string; cameraId?: string; returnTab?: 'Home' };

export type SharedIncidentFilters = { filters: AlertFilterState; setFilters: Dispatch<SetStateAction<AlertFilterState>>; search: string; setSearch: (value: string) => void; querySearch: string; siteId?: string; applyPlaceFilters?: (next: Pick<AlertFilterState, 'siteId' | 'zoneId'>, siteIntent: 'default' | 'explicit') => void };

export function IncidentListScreen({ params, onOpen, onBack, onOpenRaw, onClearCamera, shared }: { params: IncidentListParams; onOpen: (incidentId: string) => void; onBack?: () => void; onOpenRaw?: () => void; onClearCamera?: () => void; shared?: SharedIncidentFilters }) {
  const { t } = useTranslation('alerts');
  const { locale } = useAppLanguage();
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
  const searchAliasesKey = resolveAlertSearchTypeAliases(querySearch)?.join(',');
  useEffect(() => { const timer = setTimeout(() => setQuerySearch(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const siteId = shared ? shared.siteId : filters.siteId ?? params.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);
  const [cameraScope, setCameraScope] = useState({ cameraId: params.cameraId, siteId, cleared: false });
  const effectiveCameraScope = cameraScope.cameraId !== params.cameraId ? { cameraId: params.cameraId, siteId, cleared: false } : !cameraScope.cleared && cameraScope.siteId !== siteId ? { ...cameraScope, cleared: true } : cameraScope;
  if (effectiveCameraScope !== cameraScope) setCameraScope(effectiveCameraScope);
  const cameraId = effectiveCameraScope.cleared ? undefined : params.cameraId?.trim() || undefined;
  const severity = filters.severity === 'all' ? undefined : filters.severity;
  const category = filters.category ?? undefined;
  const zoneId = filters.zoneId ?? undefined;
  const fetchPage = useCallback((page: number) => services.api.listIncidents(services.session, { siteId, cameraId, zoneId, severity, category, search: querySearch || undefined, ...(searchAliasesKey ? { searchTypeAliases: searchAliasesKey.split(',') } : {}), from: params.from, to: params.to, timeBasis: params.timeBasis, status: params.status, page } satisfies MobileIncidentQuery), [services, siteId, cameraId, zoneId, severity, category, querySearch, searchAliasesKey, params.from, params.to, params.timeBasis, params.status]);
  const state = usePagedVisits(JSON.stringify([siteId, cameraId, zoneId, severity, category, querySearch, searchAliasesKey, params.from, params.to, params.status, params.timeBasis]), fetchPage);
  const categories = useMemo(() => Array.from(new Set([category, ...(state.data ?? []).map(row => readString(row, 'category'))].filter((key): key is string => Boolean(key)))), [state.data, category]);
  const windowed = typeof params.from === 'number' || typeof params.to === 'number';
  const filtered = Boolean(severity || category || zoneId || cameraId || search.trim());
  const emptyTitle = filtered ? t('noIncidentsMatch') : state.total !== 0 ? t('noIncidentsToShow') : windowed ? params.windowIntent === 'today' ? params.status === 'active' ? t('noOpenIncidentsToday') : t('noIncidentsToday') : params.status === 'active' ? t('noOpenIncidentsRange') : t('noIncidentsRange') : params.status === 'active' ? t('noOpenIncidents') : t('noIncidents');
  const emptyBody = filtered ? t('changeIncidentFilters') : state.total !== 0 ? t('noIncidentsView') : windowed ? params.windowIntent === 'today' ? t(params.status === 'active' ? siteId ? 'noOpenTodaySite' : 'noOpenTodayAll' : siteId ? 'noTodaySite' : 'noTodayAll') : t(params.status === 'active' ? 'noOpenRangeBody' : 'noRangeBody') : t(params.status === 'active' ? siteId ? 'noOpenSiteBody' : 'noOpenAllBody' : siteId ? 'noSiteBody' : 'noAllBody');
  const siteLabel = siteId ? t('siteNamed', { name: services.sites.find(site => site.id === siteId)?.name?.trim() || t('selectedSite') }) : t('allSites');
  return <AppShell title={windowed ? params.windowIntent === 'today' ? params.status === 'active' ? t('openIncidentsToday') : t('incidentsToday') : params.status === 'active' ? t('openIncidentsRange') : t('incidentsRange') : t('alertsTitle')} onBack={onBack}>
    <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
      {windowed ? <Text style={{ color: theme.color.text2 }}>{siteLabel}</Text> : null}
      <Text style={{ color: theme.color.text2 }}>{windowed ? t('incidentRange', { from: params.from === undefined ? t('noStart') : new Date(params.from).toLocaleString(locale), to: params.to === undefined ? t('noEnd') : new Date(params.to).toLocaleString(locale) }) : t('groupedAllTime')}</Text>
      <Text style={{ color: theme.color.text2 }}>{state.total === null ? t('incidentTotalUnavailable') : t('incidentsTotal', { count: state.total })}</Text>
      {cameraId ? <View><Text style={{ color: theme.color.text2 }}>{t('cameraIncidents', { camera: services.names.camera.get(cameraId) ?? t('oneCamera') })}</Text><SecondaryButton label={t('allIncidents')} onPress={onClearCamera ?? (() => {})} /></View> : null}
      <TextField label={t('searchIncidents')} value={search} onChangeText={setSearch} />
      <AlertChipRail accessibilityLabel={t('incidentSeverity')} chips={buildSeverityChips(NO_ALERT_FACETS, filters.severity, t)} onSelect={value => setFilters(current => ({ ...current, severity: value ?? 'all' }))} />
      {categories.length > 0 ? <View><Text style={{ color: theme.color.text2 }}>{t('loadedCategories')}</Text><AlertChipRail accessibilityLabel={t('incidentCategory')} chips={[{ key: null, label: t('all'), count: null, selected: !category, tone: 'primary' }, ...categories.map(key => ({ key, label: humanizeKey(key, t), count: null, selected: key === category, tone: 'primary' as const }))]} onSelect={value => setFilters(current => ({ ...current, category: value }))} /></View> : null}
      <SecondaryButton label={t('filterIncidents')} onPress={() => setFilterOpen(true)} />
      <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle={emptyTitle} emptyBody={emptyBody}>
        {rows => <View style={{ gap: theme.spacing.sm }}>{rows.map(incident => {
          const projected = projectIncident(incident, services.names, t, locale);
          return projected ? <AlertCard key={incident.incidentId} alert={projected.alert} incident={projected} onPress={() => onOpen(incident.incidentId)} /> : null;
        })}</View>}
      </ResourceBoundary>
      <LoadMoreFooter hasMore={state.hasMore} moreFailed={state.moreFailed} loading={state.refreshing} label={t('showOlderIncidents')} failureMessage={t('olderIncidentsFailed')} onPress={state.loadMore} />
      {onOpenRaw ? <SecondaryButton label={t('rawEvents')} onPress={onOpenRaw} /> : null}
    </ScrollView>
    <AlertFilterSheet filters={filters} onApplyWithIntent={shared?.applyPlaceFilters ? (next, intent) => { shared.applyPlaceFilters!(next, intent); setFilterOpen(false); } : undefined} onApply={next => { setFilters(current => ({ ...current, ...next, zoneId: next.siteId === current.siteId ? next.zoneId : null })); setFilterOpen(false); }} onClose={() => setFilterOpen(false)} sites={services.sites} zones={Array.from(services.names.zone, ([id, name]) => ({ id, name }))} visible={filterOpen} />
  </AppShell>;
}

export function IncidentDetailScreen({ incidentId, onBack, onOpenEvent }: { incidentId: string; onBack: () => void; onOpenEvent: (alertId: string) => void }) {
  const { t } = useTranslation('alerts');
  const { locale } = useAppLanguage();
  const services = useServices();
  const theme = useTheme();
  const loader = useCallback((signal: AbortSignal) => services.api.getIncident(services.session, incidentId, signal), [services, incidentId]);
  const state = useResource(loader, { key: incidentId });
  return <AppShell title={t('incident')} onBack={onBack}><ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
    <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle={t('incidentUnavailable')} emptyBody={t('incidentOutsideScope')}>
      {incident => {
        const projected = projectIncident(incident, services.names, t, locale);
        const policy = projectPolicyResults(incident, incidentId);
        const uncertainOrder = policy.unavailable || policy.results.some(result => result.orderUncertain);
        return <View style={{ gap: theme.spacing.md }}>
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.section }}>{projected?.alert.title ?? t('needsReview')}</Text>
        {projected?.originalDetails.map(text => <Text key={text} style={{ color: theme.color.text2 }}>{t('originalText', { text })}</Text>)}
        <Text style={{ color: theme.color.text2 }}>{uncertainOrder ? t('policySourceOrderUnknown') : projected?.timeRange ?? t('incidentTimeUnavailable')}</Text>
        <Text style={{ color: theme.color.text2 }}>{typeof incident.detectionCount === 'number' ? t('detections', { count: incident.detectionCount }) : t('detectionCountUnavailable')}</Text>
        {policy.unavailable ? <Text style={{ color: theme.color.text2 }}>{t('policyResultUnavailable')}</Text> : null}
        {policy.results.map(result => <View key={result.decisionId} style={{ gap: theme.spacing.sm }}>
          <Text style={{ color: theme.color.text }}>{t('policyResultName', { name: result.policyName })}</Text>
          <Text style={{ color: theme.color.text2 }}>{t(result.ownerDecision ? 'policyDecisionTime' : 'policyResponseTime', { time: new Date(result.occurredAt).toLocaleString(locale) })}</Text>
          {result.facts.map(fact => <View key={fact.id}>
            <Text style={{ color: theme.color.text2 }}>{t(fact.assurance ? 'policySourceTime' : 'policyLegacySourceTime', { name: fact.eventName, time: new Date(fact.sourceAt).toLocaleString(locale) })}</Text>
            <Text style={{ color: theme.color.text2 }}>{t(fact.assurance === 'producer_reported_unverified' ? 'policyTimeUnverified' : fact.assurance === 'producer_reported_bounded' ? 'policyTimeBounded' : 'policyTimeAssuranceMissing')}</Text>
          </View>)}
        </View>)}
        <Text style={{ color: theme.color.text2 }}>{t('incidentEvidenceHint')}</Text>
        {incident.sourceEvents.map((event, index) => <SecondaryButton key={event.id} label={index === 0 ? t('openDetection') : t('openDetectionNumber', { number: new Intl.NumberFormat(locale).format(index + 1) })} onPress={() => onOpenEvent(event.id)} />)}
      </View>; }}
    </ResourceBoundary>
  </ScrollView></AppShell>;
}

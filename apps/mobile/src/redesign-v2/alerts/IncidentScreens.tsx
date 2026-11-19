import { useAppLanguage } from '../i18n';
import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { AppState, FlatList, Pressable, Text, View, type ListRenderItemInfo } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import type { MobileIncidentQuery, MobileStaffResponse } from '../../services/veyvizPorts';
import type { CanonicalIncident, CanonicalRecord } from '../../services/canonicalModels';
import { AppShell, LoadMoreFooter, ResourceBoundary, SecondaryButton, TextField } from '../design-system/components';
import { useServices } from '../state/ServicesContext';
import { useResource } from '../state/useResource';
import { resolveAccess } from '../state/accessResolution';
import { useScope } from '../state/ScopeContext';
import { readString } from '../state/records';
import { usePagedVisits } from '../insights/usePagedVisits';
import { useTheme } from '../design-system/theme';
import { INCIDENT_EVIDENCE_HINT, ownerTimestamp, projectIncident } from './incidentProjection';
import { AlertCard } from './components/AlertCard';
import { AlertThumbnail, alertThumbnailViewability, useVisibleAlertThumbnailRows } from './components/AlertThumbnail';
import { AlertFilterButton } from './components/AlertChipRail';
import { AlertFilterSheet } from './components/AlertFilterSheet';
import type { Dispatch, SetStateAction } from 'react';
import { alertTimeWindow, buildSeverityChips, hasAlertFilters, NO_ALERT_FACETS, NO_ALERT_FILTERS, type AlertFilterState } from './alertFilters';
import { alertRowTitle, formatOccurredAt, humanizeKey, resolveAlertSearchTypeAliases, resolveDisplayCameraName } from './alertProjection';
import { projectPolicyResults } from './policyResultProjection';

export type IncidentListParams = { view: 'incidents'; windowIntent?: 'today' | 'absolute'; entryRevision?: number; from?: number; to?: number; timeBasis?: 'detection_event_time' | 'last_seen'; status?: 'active'; siteId?: string; cameraId?: string; returnTab?: 'Home' };

export type SharedIncidentFilters = { filters: AlertFilterState; setFilters: Dispatch<SetStateAction<AlertFilterState>>; search: string; setSearch: (value: string) => void; querySearch: string; siteId?: string; applyPlaceFilters?: (next: AlertFilterState, siteIntent: 'default' | 'explicit') => void };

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
  const { visibleKeys, onViewableItemsChanged } = useVisibleAlertThumbnailRows();
  const [localSearch, setLocalSearch] = useState('');
  const search = shared?.search ?? localSearch;
  const setSearch = shared?.setSearch ?? setLocalSearch;
  const [localQuerySearch, setQuerySearch] = useState('');
  const querySearch = shared?.querySearch ?? localQuerySearch;
  const searchAliasesKey = resolveAlertSearchTypeAliases(querySearch)?.join(',');
  const usesSharedSearch = shared !== undefined;
  useEffect(() => {
    if (usesSharedSearch) return;
    const timer = setTimeout(() => setQuerySearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search, usesSharedSearch]);
  const siteId = shared ? shared.siteId : filters.siteId ?? params.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);
  const [cameraScope, setCameraScope] = useState({ cameraId: params.cameraId, siteId, cleared: false });
  const effectiveCameraScope = cameraScope.cameraId !== params.cameraId ? { cameraId: params.cameraId, siteId, cleared: false } : !cameraScope.cleared && cameraScope.siteId !== siteId ? { ...cameraScope, cleared: true } : cameraScope;
  if (effectiveCameraScope !== cameraScope) setCameraScope(effectiveCameraScope);
  const cameraId = effectiveCameraScope.cleared ? undefined : params.cameraId?.trim() || undefined;
  const severity = filters.severity === 'all' ? undefined : filters.severity;
  const category = filters.category ?? undefined;
  const zoneId = filters.zoneId ?? undefined;
  const { from, to } = alertTimeWindow(filters.timeRange, { from: params.from, to: params.to });
  const timeBasis = params.timeBasis ?? (filters.timeRange ? 'detection_event_time' : undefined);
  const fetchPage = useCallback((page: number) => services.api.listIncidents(services.session, { siteId, cameraId, zoneId, severity, category, search: querySearch || undefined, ...(searchAliasesKey ? { searchTypeAliases: searchAliasesKey.split(',') } : {}), from, to, timeBasis, status: params.status, page } satisfies MobileIncidentQuery), [services.api, services.session, siteId, cameraId, zoneId, severity, category, querySearch, searchAliasesKey, from, to, timeBasis, params.status]);
  const state = usePagedVisits(JSON.stringify([siteId, cameraId, zoneId, severity, category, querySearch, searchAliasesKey, from, to, params.status, timeBasis]), fetchPage);
  const categories = useMemo(() => Array.from(new Set([category, ...(state.data ?? []).map(row => readString(row, 'category'))].filter((key): key is string => Boolean(key)))), [state.data, category]);
  const windowed = from !== undefined || to !== undefined;
  const filtered = Boolean(severity || category || zoneId || cameraId || search.trim() || filters.timeRange);
  const emptyTitle = filtered ? t('noIncidentsMatch') : state.total !== 0 ? t('noIncidentsToShow') : windowed ? params.windowIntent === 'today' ? params.status === 'active' ? t('noOpenIncidentsToday') : t('noIncidentsToday') : params.status === 'active' ? t('noOpenIncidentsRange') : t('noIncidentsRange') : params.status === 'active' ? t('noOpenIncidents') : t('noIncidents');
  const emptyBody = filtered ? t('changeIncidentFilters') : state.total !== 0 ? t('noIncidentsView') : windowed ? params.windowIntent === 'today' ? t(params.status === 'active' ? siteId ? 'noOpenTodaySite' : 'noOpenTodayAll' : siteId ? 'noTodaySite' : 'noTodayAll') : t(params.status === 'active' ? 'noOpenRangeBody' : 'noRangeBody') : t(params.status === 'active' ? siteId ? 'noOpenSiteBody' : 'noOpenAllBody' : siteId ? 'noSiteBody' : 'noAllBody');
  const siteLabel = siteId ? t('siteNamed', { name: services.sites.find(site => site.id === siteId)?.name?.trim() || t('selectedSite') }) : t('allSites');
  const renderIncident = useCallback(({ item }: ListRenderItemInfo<CanonicalIncident>) => {
    const projected = projectIncident(item, services.names, t, locale);
    const thumbnailAlertId = visibleKeys.has(item.incidentId)
      ? readString(item.latestImage, 'sourceEventId') ?? item.latestImageEventId ?? (projected?.alert.hasPreview ? item.latestEventId : undefined)
      : undefined;
    return projected ? <AlertCard alert={projected.alert} incident={projected} thumbnailAlertId={thumbnailAlertId} onPress={() => onOpen(item.incidentId)} /> : null;
  }, [locale, onOpen, services.names, t, visibleKeys]);
  const incidents = state.status === 'ready' || state.status === 'partial' || state.status === 'stale' ? state.data : null;

  const header = (
    <View style={{ gap: theme.spacing.xs, paddingBottom: theme.spacing.sm }}>
      {windowed ? <Text style={{ color: theme.color.text2 }}>{siteLabel}</Text> : null}
      <Text style={{ color: theme.color.text2 }}>{windowed ? t('incidentRange', { from: from === undefined ? t('noStart') : new Date(from).toLocaleString(locale), to: to === undefined ? t('noEnd') : new Date(to).toLocaleString(locale) }) : t('groupedAllTime')}</Text>
      <Text style={{ color: theme.color.text2 }}>{state.total === null ? t('incidentTotalUnavailable') : t('incidentsTotal', { count: state.total })}</Text>
      {cameraId ? <View><Text style={{ color: theme.color.text2 }}>{t('cameraIncidents', { camera: services.names.camera.get(cameraId) ?? t('oneCamera') })}</Text><SecondaryButton label={t('allIncidents')} onPress={onClearCamera ?? (() => {})} /></View> : null}
      <TextField label={t('searchIncidents')} value={search} onChangeText={setSearch} />
      <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle={emptyTitle} emptyBody={emptyBody}>
        {() => null}
      </ResourceBoundary>
    </View>
  );
  const footer = (
    <View style={{ gap: theme.spacing.md, paddingTop: incidents?.length ? theme.spacing.md : 0 }}>
      <LoadMoreFooter hasMore={state.hasMore} moreFailed={state.moreFailed} loading={state.refreshing} label={t('showOlderIncidents')} failureMessage={t('olderIncidentsFailed')} onPress={state.loadMore} />
      {onOpenRaw ? <SecondaryButton label={t('rawEvents')} onPress={onOpenRaw} /> : null}
    </View>
  );
  return <AppShell title={windowed ? params.windowIntent === 'today' ? params.status === 'active' ? t('openIncidentsToday') : t('incidentsToday') : params.status === 'active' ? t('openIncidentsRange') : t('incidentsRange') : t('alertsTitle')} onBack={onBack}>
    <FlatList
      contentContainerStyle={{ padding: theme.spacing.md, paddingBottom: theme.touch.minimum + theme.spacing.xl }}
      data={incidents}
      extraData={visibleKeys}
      viewabilityConfig={alertThumbnailViewability}
      onViewableItemsChanged={onViewableItemsChanged}
      renderItem={renderIncident}
      keyExtractor={item => item.incidentId}
      initialNumToRender={4}
      maxToRenderPerBatch={4}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
    />
    <AlertFilterButton active={hasAlertFilters(filters)} onPress={() => setFilterOpen(true)} />
    <AlertFilterSheet
      categoryChips={categories.length ? [
        { key: null, label: t('all'), count: null, selected: !category, tone: 'primary' },
        ...categories.map(key => ({ key, label: humanizeKey(key, t), count: null, selected: key === category, tone: 'primary' as const })),
      ] : []}
      severityChips={buildSeverityChips(NO_ALERT_FACETS, filters.severity, t)}
      filters={filters}
      onApplyWithIntent={shared?.applyPlaceFilters ? (next, intent) => { shared.applyPlaceFilters!(next, intent); setFilterOpen(false); } : undefined}
      onApply={next => { setFilters(next); setFilterOpen(false); }}
      onClose={() => setFilterOpen(false)}
      sites={services.sites}
      zones={Array.from(services.names.zone, ([id, name]) => ({ id, name }))}
      visible={filterOpen}
    />
  </AppShell>;
}

export function IncidentDetailScreen({ incidentId, onBack, onOpenEvent }: { incidentId: string; onBack: () => void; onOpenEvent: (alertId: string) => void }) {
  const { t } = useTranslation('alerts');
  const { locale } = useAppLanguage();
  const services = useServices();
  const theme = useTheme();
  const loader = useCallback((signal: AbortSignal) => services.api.getIncident(services.session, incidentId, signal), [services, incidentId]);
  const state = useResource(loader, { key: incidentId });
  const { visibleKeys, onViewableItemsChanged } = useVisibleAlertThumbnailRows();
  return <AppShell title={t('incident')} onBack={onBack}>
    <ResourceBoundary state={state} onRetry={state.reload} onReauthenticate={services.onRequestReauth} emptyTitle={t('incidentUnavailable')} emptyBody={t('incidentOutsideScope')} style={{ flex: 1 }}>
      {incident => {
        const projected = projectIncident(incident, services.names, t, locale);
        const policy = projectPolicyResults(incident, incidentId);
        const uncertainOrder = policy.unavailable || policy.results.some(result => result.orderUncertain);
        const heading = <View style={{ gap: theme.spacing.xs, marginBottom: theme.spacing.sm }}>
        <Text style={{ color: theme.color.text, fontSize: theme.fontSize.section, fontFamily: theme.fontFamily.bold }}>{projected?.alert.title ?? t('needsReview')}</Text>
        {projected?.alert.cameraName ? <Text style={{ color: theme.color.text2 }}>{projected.alert.cameraName}</Text> : null}
        <Text style={{ color: theme.color.text2 }}>{uncertainOrder ? t('policySourceOrderUnknown') : projected?.timeRange ?? t('incidentTimeUnavailable')}</Text>
        <Text style={{ color: theme.color.text2 }}>{typeof incident.detectionCount === 'number' ? t('detections', { count: incident.detectionCount }) : t('detectionCountUnavailable')}</Text>
        </View>;
        const policyAndStaff = <View style={{ gap: theme.spacing.md, marginTop: theme.spacing.md }}>
        {projected?.originalDetails.map(text => <Text key={text} style={{ color: theme.color.text2 }}>{t('originalText', { text })}</Text>)}
        {policy.unavailable ? <Text style={{ color: theme.color.text2 }}>{t('policyResultUnavailable')}</Text> : null}
        {policy.results.map(result => <View key={result.decisionId} style={{ gap: theme.spacing.sm }}>
          <Text style={{ color: theme.color.text }}>{t('policyResultName', { name: result.policyName })}</Text>
          {result.severity && <Text style={{ color: theme.color.text2 }}>{t('policyResponseSeverity', { severity: t(`policySeverity_${result.severity}`) })}</Text>}
          {result.notification && <Text style={{ color: theme.color.text2 }}>{t('policyNotificationStatus', { occasion: t(`policyOccasion_${result.notification.occasion}`), status: t(`policyNotification_${result.notification.status}`) })}</Text>}
          <Text style={{ color: theme.color.text2 }}>{t(result.ownerDecision ? 'policyDecisionTime' : 'policyResponseTime', { time: new Date(result.occurredAt).toLocaleString(locale) })}</Text>
          {result.facts.map(fact => <View key={fact.id}>
            <Text style={{ color: theme.color.text2 }}>{t(fact.assurance ? 'policySourceTime' : 'policyLegacySourceTime', { name: fact.eventName, time: new Date(fact.sourceAt).toLocaleString(locale) })}</Text>
            {fact.originalSeverity && <Text style={{ color: theme.color.text2 }}>{t('policyOriginalSeverity', { severity: t(`policySeverity_${fact.originalSeverity}`) })}</Text>}
            <Text style={{ color: theme.color.text2 }}>{t(fact.assurance === 'producer_reported_unverified' ? 'policyTimeUnverified' : fact.assurance === 'producer_reported_bounded' ? 'policyTimeBounded' : 'policyTimeAssuranceMissing')}</Text>
          </View>)}
        </View>)}
        <IncidentStaffStatus incidentId={incidentId} siteId={readString(incident, 'siteId')} cameraId={readString(incident, 'cameraId')} />
        </View>;
        return <FlatList
          contentContainerStyle={{ padding: theme.spacing.md }}
          data={incident.sourceEvents}
          keyExtractor={event => event.id}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={5}
          extraData={visibleKeys}
          viewabilityConfig={alertThumbnailViewability}
          onViewableItemsChanged={onViewableItemsChanged}
          ListHeaderComponent={heading}
          ListEmptyComponent={<Text style={{ color: theme.color.text2 }}>{t('incidentDetectionsUnavailable')}</Text>}
          ListFooterComponent={policyAndStaff}
          renderItem={({ item, index }) =>
            <IncidentDetectionRow
              event={item}
              index={index}
              showPreview={visibleKeys.has(item.id)}
              onOpen={onOpenEvent}
            />
          }
        />;
      }}
    </ResourceBoundary>
  </AppShell>;
}

const detectionPreviewSize = { width: 108, height: 68 };

function IncidentDetectionRow({ event, index, showPreview, onOpen }: {
  event: CanonicalRecord & { id: string };
  index: number;
  showPreview: boolean;
  onOpen: (alertId: string) => void;
}) {
  const { t } = useTranslation('alerts');
  const { locale } = useAppLanguage();
  const { names } = useServices();
  const theme = useTheme();
  const type = readString(event, 'typeKey', 'type');
  const eventTitle = readString(event, 'title') ?? type;
  const title = eventTitle || readString(event, 'typeLabel')
    ? alertRowTitle({ ...event, typeKey: type, title: eventTitle }, t)
    : t('detectionNumber', { number: new Intl.NumberFormat(locale).format(index + 1) });
  const time = formatOccurredAt(ownerTimestamp(event, 'ts', 'occurredAt') ?? readString(event, 'ts', 'occurredAt'), t, locale);
  const camera = resolveDisplayCameraName({
    cameraId: readString(event, 'cameraId') ?? readString(event.presentation, 'cameraId'),
    cameraName: readString(event, 'cameraName') ?? readString(event.presentation, 'cameraName'),
  }, names) ?? readString(event.presentation, 'cameraName');
  const hasPreview = event.hasPreview === true || Boolean(readString(event, 'snapshotUrl'));
  const hasClip = event.hasClip === true || Boolean(readString(event, 'alertRecordingUrl'));
  const fallback = (
    <View style={{
      ...detectionPreviewSize,
      backgroundColor: theme.color.surface2,
      borderRadius: theme.radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
    }}>
      <MaterialIcons name={hasClip ? 'play-circle-outline' : hasPreview ? 'image' : 'image-not-supported'} size={22} color={theme.color.text2} />
    </View>
  );
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={[title, camera, time, hasClip ? t('playVideo') : null].filter(Boolean).join('. ')}
    onPress={() => onOpen(event.id)}
    style={({ pressed }) => ({
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
      paddingVertical: theme.spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: theme.color.border,
      backgroundColor: pressed ? theme.color.surface2 : theme.color.bg,
    })}
  >
    {showPreview && hasPreview ? <AlertThumbnail alertId={event.id} size={detectionPreviewSize} fallback={fallback} /> : fallback}
    <View style={{ flex: 1, gap: theme.spacing.xxs }}>
      <Text numberOfLines={2} style={{ color: theme.color.text, fontFamily: theme.fontFamily.bold, fontSize: theme.fontSize.body }}>{title}</Text>
      {camera ? <Text numberOfLines={2} style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{camera}</Text> : null}
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.caption }}>{time}</Text>
    </View>
    <MaterialIcons name="chevron-right" size={20} color={theme.color.text2} />
  </Pressable>;
}

function IncidentStaffStatus({ incidentId, siteId, cameraId }: { incidentId: string; siteId: string | null; cameraId: string | null }) {
  const { t } = useTranslation('alerts'); const services = useServices(); const { scope, scopeReady, scopeGeneration } = useScope(); const theme = useTheme();
  const navigation = React.useContext(NavigationContext);
  const session = services.session;
  const allowed = Boolean(scopeReady && services.access?.accessRevision && siteId && cameraId && session.accessToken?.trim() && session.tenantId?.trim() && session.principalId?.trim() && session.sessionId?.trim() &&
    (scope.kind === 'all-sites' || scope.siteId === siteId) &&
    ['alerts.alerts.read', 'operations.ledger.read', 'operations.events.review'].every(permission => services.access.can?.(permission, cameraId)));
  const authority = JSON.stringify([session.tenantId, session.principalId, session.sessionId, services.access?.accessRevision, scopeGeneration, scope.kind, scope.kind === 'site' ? scope.siteId : '', incidentId, siteId, cameraId, allowed]);
  const life = useRef({ authority, generation: 0 });
  if (life.current.authority !== authority) life.current = { authority, generation: life.current.generation + 1 };
  const key = JSON.stringify([authority, life.current.generation]); const current = useRef(key); current.current = key;
  const request = useRef<AbortController | null>(null); const command = useRef<{ key: string; id: string } | null>(null);
  const [state, setState] = useState<{ key: string; pending?: boolean; result?: MobileStaffResponse; observedAt?: number } | null>(null);
  const [foreground, setForeground] = useState(() => AppState.currentState == null || AppState.currentState === 'active');
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => () => request.current?.abort(), [key]);
  useEffect(() => {
    const clear = () => { request.current?.abort(); request.current = null; setState(null); };
    const app = AppState.addEventListener('change', next => { setForeground(next === 'active'); if (next !== 'active') clear(); });
    const blur = navigation?.addListener('blur', () => { setFocused(false); clear(); });
    const focus = navigation?.addListener('focus', () => setFocused(true));
    return () => { app.remove(); blur?.(); focus?.(); };
  }, [navigation]);
  const visible = state?.key === key ? state : null;
  async function read() {
    if (!allowed || !foreground || !focused || !siteId || !cameraId || visible?.pending) return;
    const requestKey = key, requestedSiteId = siteId, requestedCameraId = cameraId, controller = new AbortController(); request.current?.abort(); request.current = controller;
    setState({ key: requestKey, pending: true });
    try {
      if (command.current?.key !== requestKey) command.current = { key: requestKey, id: Crypto.randomUUID() };
      const commandId = command.current.id;
      const currentAuthority = async () => {
        const readback = await services.api.me(session, controller.signal);
        if (!readback.ok || controller.signal.aborted || current.current !== requestKey || readback.data.principalType !== 'user' ||
          !Array.isArray(readback.data.principalIds) || !readback.data.principalIds.includes(session.principalId!.trim())) return false;
        const fresh = resolveAccess(readback.data);
        return fresh.accessRevision === services.access.accessRevision &&
          ['alerts.alerts.read', 'operations.ledger.read', 'operations.events.review'].every(permission => fresh.can?.(permission, requestedCameraId));
      };
      if (!await currentAuthority()) { if (!controller.signal.aborted && current.current === requestKey) setState({key:requestKey,result:{available:false}}); return; }
      const result = await services.api.getIncidentStaffResponse(session, { incidentId, siteId: requestedSiteId, cameraId: requestedCameraId, commandId }, controller.signal);
      if (!await currentAuthority()) { if (!controller.signal.aborted && current.current === requestKey) setState({key:requestKey,result:{available:false}}); return; }
      if (!controller.signal.aborted && current.current === requestKey) setState({ key: requestKey, result: result.ok ? result.data : { available: false }, observedAt: Date.now() });
    } catch { if (!controller.signal.aborted && current.current === requestKey) setState({ key: requestKey, result: { available: false } }); }
  }
  if (!allowed) return null;
  return <View style={{ gap: theme.spacing.sm }}>
    <SecondaryButton label={t('staffResponseRead')} onPress={() => void read()} disabled={!foreground || !focused || Boolean(visible?.pending)} />
    {visible?.pending ? <Text style={{ color: theme.color.text2 }}>{t('staffResponseLoading')}</Text> : null}
    {visible?.result && !visible.result.available ? <Text style={{ color: theme.color.text2 }}>{t('staffResponseUnavailable')}</Text> : null}
    {visible?.result?.available ? <>
      <Text style={{ color: theme.color.text2 }}>{t('staffResponseAsOf', { time: new Date(visible.observedAt!).toLocaleTimeString() })}</Text>
      <Text style={{ color: theme.color.text2 }}>{t(`staffResponseState_${visible.result.state}`)}</Text>
    </> : null}
  </View>;
}

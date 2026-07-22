import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MobileAlertListItem } from '@veyviz/contracts';
import { api } from '../runtime';
import { useMobileSession } from '../../src/providers/SessionProvider';
import { useSelectedScope } from '../../src/providers/ScopeProvider';
import { parseAlertRows, privatePreviewReference } from '../../src/features/alerts/alertContracts';
import { PrivateAlertImage } from '../../src/features/alerts/PrivateAlertImage';
import { privateAlertMediaCache } from '../../src/features/alerts/privateAlertMediaCache';
import {
  DEFAULT_ALERT_FILTERS,
  alertDestination,
  alertFailureMessage,
  filtersForStableSeverityFacets,
  formatAlertTime,
  locationLabel,
  toOwnerAlertFilters,
  updateFilterText,
  updateFilterTime,
  type AlertFilterState,
} from '../../src/features/alerts/alertPolicy';
import {
  buildAlertFilterReferences,
  type AlertFilterOption,
  type AlertFilterReferences,
} from '../../src/features/alerts/alertFilterReferences';
import {
  AlertTopBar,
  SeverityBadge,
  SeveritySummary,
  alertPalette,
} from '../../src/ui/alerts/AlertPresentationPrimitives';

type ScreenState =
  | { status: 'loading'; alerts: MobileAlertListItem[] }
  | { status: 'ready'; alerts: MobileAlertListItem[]; rejected: number }
  | { status: 'error'; alerts: MobileAlertListItem[]; message: string };

export default function AlertsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string; cameraResourceId?: string }>();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [filters, setFilters] = React.useState<AlertFilterState>(() => ({
    ...DEFAULT_ALERT_FILTERS,
    status: singleParam(params.status),
    cameraResourceId: singleParam(params.cameraResourceId),
  }));
  const [draft, setDraft] = React.useState(filters);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [timeDraft, setTimeDraft] = React.useState({ from: '', to: '' });
  const [timeError, setTimeError] = React.useState('');
  const [filterReferences, setFilterReferences] = React.useState<AlertFilterReferences>({
    floors: [],
    zones: [],
    cameras: [],
  });
  const [state, setState] = React.useState<ScreenState>({ status: 'loading', alerts: [] });
  const [severityFacets, setSeverityFacets] = React.useState<{
    rows: Array<{ severity: string; count: number }>;
    total?: number;
  }>({ rows: [] });
  const requestSequence = React.useRef(0);
  const mediaScopeKey =
    session.status === 'authenticated'
      ? `${session.session.tenantId ?? ''}:${session.session.principalId ?? session.session.sessionId ?? ''}`
      : 'signed-out';

  React.useEffect(() => {
    void privateAlertMediaCache.clear();
    return () => {
      void privateAlertMediaCache.clear();
    };
  }, [mediaScopeKey]);

  const load = React.useCallback(
    async (refresh = false) => {
      if (session.status !== 'authenticated' || !scope.siteId) {
        setState({
          status: 'error',
          alerts: [],
          message: 'Select an available site to view alerts.',
        });
        return;
      }
      const sequence = ++requestSequence.current;
      if (!refresh) setState((previous) => ({ status: 'loading', alerts: previous.alerts }));
      const [rowsResult, aggregateResult, camerasResult, zonesResult] = await Promise.all([
        api.getAlerts(session.session, scope.siteId, 1, toOwnerAlertFilters(filters)),
        api.getAlertAggregate(
          session.session,
          scope.siteId,
          filtersForStableSeverityFacets(filters),
        ),
        api.getCameras(session.session, scope.siteId),
        api.listZones(session.session),
      ]);
      if (sequence !== requestSequence.current) return;
      if (!rowsResult.ok) {
        setState({ status: 'error', alerts: [], message: alertFailureMessage(rowsResult.error) });
        return;
      }
      const parsed = parseAlertRows(rowsResult.data);
      setState({ status: 'ready', alerts: parsed.accepted, rejected: parsed.rejected });
      setFilterReferences(
        buildAlertFilterReferences(
          camerasResult.ok ? camerasResult.data : [],
          zonesResult.ok ? zonesResult.data : [],
          scope.siteId,
        ),
      );
      setSeverityFacets(
        aggregateResult.ok
          ? { rows: aggregateResult.data.bySeverity, total: aggregateResult.data.total }
          : { rows: [] },
      );
    },
    [filters, scope.siteId, session],
  );

  React.useEffect(() => {
    void load();
    return () => {
      requestSequence.current += 1;
    };
  }, [load]);

  const apply = () => {
    const withFrom = updateFilterTime(draft, 'from', timeDraft.from);
    const next = updateFilterTime(withFrom, 'to', timeDraft.to);
    if (
      (timeDraft.from.trim() && next.from === undefined) ||
      (timeDraft.to.trim() && next.to === undefined)
    ) {
      setTimeError('Enter a valid start and end time.');
      return;
    }
    if (next.from !== undefined && next.to !== undefined && next.from > next.to) {
      setTimeError('Start time must be before end time.');
      return;
    }
    setTimeError('');
    setFilters(next);
    setFiltersOpen(false);
  };

  return (
    <View style={styles.container}>
      <AlertTopBar
        filtersOpen={filtersOpen}
        onFilters={() => {
          setDraft(filters);
          setTimeDraft({ from: editableTime(filters.from), to: editableTime(filters.to) });
          setTimeError('');
          setFiltersOpen((open) => !open);
        }}
        subtitle={scope.sites.find((site) => site.id === scope.siteId)?.name ?? 'Selected site'}
        title="Alerts"
      />

      <TextInput
        accessibilityLabel="Search alerts"
        onChangeText={(value) =>
          setFilters((current) => updateFilterText(current, 'search', value))
        }
        placeholder="Search alerts"
        placeholderTextColor="#64748b"
        returnKeyType="search"
        style={styles.search}
        value={filters.search ?? ''}
      />

      <SeveritySummary
        onSelect={(severity) => setFilters((current) => ({ ...current, severity }))}
        rows={severityFacets.rows}
        selected={filters.severity}
        total={severityFacets.total}
      />

      {filtersOpen ? (
        <View accessibilityLabel="Alert filters" style={styles.filterPanel}>
          <View style={styles.filterRow}>
            {['open', 'acknowledged', 'resolved'].map((status) => (
              <Pressable
                key={status}
                accessibilityRole="button"
                onPress={() =>
                  setDraft((current) => ({
                    ...current,
                    status: current.status === status ? undefined : status,
                  }))
                }
                style={[styles.choice, draft.status === status && styles.choiceSelected]}
              >
                <Text style={styles.choiceText}>{humanize(status)}</Text>
              </Pressable>
            ))}
          </View>
          <FilterInput
            label="Type"
            value={draft.type}
            onChange={(value) => setDraft((current) => updateFilterText(current, 'type', value))}
          />
          <FilterInput
            label="Category"
            value={draft.category}
            onChange={(value) =>
              setDraft((current) => updateFilterText(current, 'category', value))
            }
          />
          <FilterChoices
            label="Floor"
            options={filterReferences.floors}
            value={draft.floorId}
            onSelect={(floorId) => setDraft((current) => ({ ...current, floorId }))}
          />
          <FilterChoices
            label="Zone"
            options={filterReferences.zones}
            value={draft.zoneId}
            onSelect={(zoneId) => setDraft((current) => ({ ...current, zoneId }))}
          />
          <FilterChoices
            label="Camera"
            options={filterReferences.cameras}
            value={draft.cameraResourceId}
            onSelect={(cameraResourceId) =>
              setDraft((current) => ({ ...current, cameraResourceId }))
            }
          />
          <View style={styles.timeRow}>
            <FilterInput
              label="From time"
              placeholder="YYYY-MM-DDTHH:mm:ssZ"
              value={timeDraft.from}
              onChange={(from) => setTimeDraft((current) => ({ ...current, from }))}
            />
            <FilterInput
              label="To time"
              placeholder="YYYY-MM-DDTHH:mm:ssZ"
              value={timeDraft.to}
              onChange={(to) => setTimeDraft((current) => ({ ...current, to }))}
            />
          </View>
          {timeError ? (
            <Text
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
              style={styles.errorText}
            >
              {timeError}
            </Text>
          ) : null}
          <View style={styles.filterRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                setDraft({
                  ...DEFAULT_ALERT_FILTERS,
                  order: draft.order === 'occurredAt_desc' ? 'occurredAt_asc' : 'occurredAt_desc',
                })
              }
              style={styles.choice}
            >
              <Text style={styles.choiceText}>
                {draft.order === 'occurredAt_desc' ? 'Newest first' : 'Oldest first'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDraft(DEFAULT_ALERT_FILTERS);
                setFilters(DEFAULT_ALERT_FILTERS);
                setTimeDraft({ from: '', to: '' });
                setTimeError('');
                setFiltersOpen(false);
              }}
              style={styles.choice}
            >
              <Text style={styles.choiceText}>Reset</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={apply} style={styles.applyButton}>
              <Text style={styles.applyText}>Apply</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {state.status === 'loading' && state.alerts.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color="#2563eb" />
          <Text style={styles.stateText}>Loading alerts.</Text>
        </View>
      ) : state.status === 'error' ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{state.message}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={styles.applyButton}
          >
            <Text style={styles.applyText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={state.alerts}
          keyExtractor={(item) => item.alertId}
          refreshControl={
            <RefreshControl
              refreshing={state.status === 'loading'}
              onRefresh={() => void load(true)}
            />
          }
          renderItem={({ item }) => (
            <AlertCard
              alert={item}
              onPress={() => router.push(alertDestination(item.alertId))}
              session={session.status === 'authenticated' ? session.session : null}
            />
          )}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={styles.stateTitle}>No alerts found</Text>
              <Text style={styles.stateText}>Try changing the current filters.</Text>
            </View>
          }
          ListHeaderComponent={
            state.status === 'ready' && state.rejected > 0 ? (
              <Text style={styles.partialText}>Some alerts are temporarily unavailable.</Text>
            ) : null
          }
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );
}

function AlertCard(props: {
  alert: MobileAlertListItem;
  session: import('@veyviz/mobile-runtime').AuthSession | null;
  onPress(): void;
}) {
  const preview = privatePreviewReference(props.alert);
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={styles.card}>
      {preview && props.session ? (
        <PrivateAlertImage
          accessibilityLabel={`${props.alert.title} protected evidence thumbnail`}
          alertId={props.alert.alertId}
          path={preview.path}
          session={props.session}
          style={styles.thumbnail}
        />
      ) : (
        <View style={[styles.thumbnail, styles.noThumbnail]}>
          <Text style={styles.noThumbnailText}>
            {props.alert.evidence.state === 'processing'
              ? 'Evidence processing'
              : 'No still evidence'}
          </Text>
        </View>
      )}
      <View style={styles.cardBody}>
        <View style={styles.cardTop}>
          <Text numberOfLines={2} style={styles.title}>
            {props.alert.title}
          </Text>
          <SeverityBadge severity={props.alert.severity} />
        </View>
        <Text style={styles.camera}>{props.alert.location.cameraName}</Text>
        {locationLabel(props.alert) ? (
          <Text numberOfLines={1} style={styles.metadata}>
            {locationLabel(props.alert)}
          </Text>
        ) : null}
        <Text style={styles.metadata}>
          {formatAlertTime(props.alert.occurredAt)} / {humanize(props.alert.status)}
        </Text>
      </View>
    </Pressable>
  );
}

function FilterInput(props: {
  label: string;
  placeholder?: string;
  value?: string;
  onChange(value: string): void;
}) {
  return (
    <TextInput
      accessibilityLabel={props.label}
      onChangeText={props.onChange}
      placeholder={props.placeholder ?? props.label}
      placeholderTextColor="#64748b"
      style={styles.filterInput}
      value={props.value ?? ''}
    />
  );
}

function FilterChoices(props: {
  label: string;
  options: AlertFilterOption[];
  value?: string;
  onSelect(value: string | undefined): void;
}) {
  if (props.options.length === 0) return null;
  return (
    <View accessibilityLabel={`${props.label} filter`} style={styles.filterGroup}>
      <Text style={styles.filterLabel}>{props.label}</Text>
      <View style={styles.filterRow}>
        {props.options.map((option) => {
          const selected = option.id === props.value;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => props.onSelect(selected ? undefined : option.id)}
              style={[styles.choice, selected && styles.choiceSelected]}
            >
              <Text numberOfLines={1} style={styles.choiceText}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function editableTime(timestamp?: number) {
  if (timestamp === undefined) return '';
  const value = new Date(timestamp);
  return Number.isFinite(value.getTime()) ? value.toISOString() : '';
}

function singleParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}
function humanize(value: string) {
  return value.replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: alertPalette.background },
  headerRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  header: { color: '#0f172a', fontSize: 27, fontWeight: '800' },
  scopeText: { color: '#64748b', marginTop: 2 },
  filterButton: {
    borderColor: '#cbd5e1',
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  filterButtonText: { color: '#1d4ed8', fontWeight: '700' },
  search: {
    backgroundColor: '#fff',
    borderColor: '#cbd5e1',
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 14,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  facets: { flexGrow: 0, marginVertical: 12 },
  facet: {
    backgroundColor: '#e2e8f0',
    borderRadius: 18,
    marginRight: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  facetSelected: { backgroundColor: '#1d4ed8' },
  facetText: { color: '#334155', fontWeight: '600' },
  facetTextSelected: { color: '#fff' },
  filterPanel: {
    backgroundColor: '#fff',
    borderColor: '#cbd5e1',
    borderRadius: 12,
    borderWidth: 1,
    gap: 9,
    marginBottom: 12,
    padding: 12,
  },
  filterGroup: { gap: 6 },
  filterLabel: { color: '#334155', fontSize: 12, fontWeight: '700' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timeRow: { flexDirection: 'row', gap: 8 },
  choice: {
    borderColor: '#cbd5e1',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  choiceSelected: { backgroundColor: '#dbeafe', borderColor: '#2563eb' },
  choiceText: { color: '#334155', fontWeight: '600' },
  filterInput: {
    borderColor: '#cbd5e1',
    borderRadius: 8,
    borderWidth: 1,
    flex: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  applyButton: {
    backgroundColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  applyText: { color: '#fff', fontWeight: '700' },
  centered: { alignItems: 'center', justifyContent: 'center', minHeight: 180, padding: 24 },
  stateTitle: { color: '#0f172a', fontSize: 18, fontWeight: '700' },
  stateText: { color: '#64748b', marginTop: 8, textAlign: 'center' },
  errorText: { color: '#b91c1c', marginBottom: 14, textAlign: 'center' },
  partialText: { color: '#92400e', marginBottom: 10 },
  listContent: { paddingBottom: 24 },
  card: {
    backgroundColor: '#fff',
    borderColor: '#e2e8f0',
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
  },
  thumbnail: { borderRadius: 0 },
  noThumbnail: { alignItems: 'center', justifyContent: 'center' },
  noThumbnailText: { color: '#64748b' },
  cardBody: { gap: 4, padding: 13 },
  cardTop: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  title: { color: '#0f172a', flex: 1, fontSize: 17, fontWeight: '700' },
  severity: {
    borderRadius: 12,
    fontSize: 10,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  critical: { backgroundColor: '#fee2e2', color: '#991b1b' },
  high: { backgroundColor: '#ffedd5', color: '#9a3412' },
  medium: { backgroundColor: '#fef3c7', color: '#92400e' },
  low: { backgroundColor: '#e0f2fe', color: '#075985' },
  camera: { color: '#334155', fontWeight: '600' },
  metadata: { color: '#64748b', fontSize: 12 },
});

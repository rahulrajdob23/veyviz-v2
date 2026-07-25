import React from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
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
  AlertCard,
  AlertListState,
  AlertNotice,
  AlertTopBar,
  SeveritySummary,
} from '../../src/ui/alerts/AlertPresentationPrimitives';
import { colors, dimensions, radii, spacing, typography } from '../../src/ui/theme';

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

  // The tab layout already pads the scene for the status bar, so this screen
  // uses a plain View; a safe-area wrapper here would inset the header twice.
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

      <View style={styles.searchRow}>
        <MaterialIcons color={colors.textSecondary} name="search" size={18} />
        <TextInput
          accessibilityLabel="Search alerts"
          onChangeText={(value) =>
            setFilters((current) => updateFilterText(current, 'search', value))
          }
          placeholder="Search alerts"
          placeholderTextColor={colors.outline}
          returnKeyType="search"
          selectionColor={colors.primary}
          style={styles.search}
          value={filters.search ?? ''}
        />
      </View>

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
                accessibilityState={{ selected: draft.status === status }}
                onPress={() =>
                  setDraft((current) => ({
                    ...current,
                    status: current.status === status ? undefined : status,
                  }))
                }
                style={[styles.choice, draft.status === status && styles.choiceSelected]}
              >
                <Text style={[styles.choiceText, draft.status === status && styles.choiceTextOn]}>
                  {humanize(status)}
                </Text>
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
          <AlertListState kind="loading" message="Loading alerts." title="Live queue" />
        </View>
      ) : state.status === 'error' ? (
        <View style={styles.centered}>
          <AlertListState
            kind="error"
            message={state.message}
            onRetry={() => void load()}
            retryLabel="Retry"
            title="Alerts unavailable"
          />
        </View>
      ) : (
        <FlatList
          data={state.alerts}
          keyExtractor={(item) => item.alertId}
          refreshControl={
            <RefreshControl
              refreshing={state.status === 'loading'}
              tintColor={colors.primary}
              onRefresh={() => void load(true)}
            />
          }
          renderItem={({ item }) => (
            <AlertCard
              alert={item}
              onPress={() => router.push(alertDestination(item.alertId))}
              thumbnail={
                <AlertThumbnail
                  alert={item}
                  session={session.status === 'authenticated' ? session.session : null}
                />
              }
            />
          )}
          ListEmptyComponent={
            <AlertListState
              kind="empty"
              message="Try changing the current filters."
              title="No alerts found"
            />
          }
          ListHeaderComponent={
            state.status === 'ready' && state.rejected > 0 ? (
              <AlertNotice message="Some alerts are temporarily unavailable." />
            ) : null
          }
          ItemSeparatorComponent={ListGap}
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );
}

function ListGap() {
  return <View style={styles.listGap} />;
}

function AlertThumbnail(props: {
  alert: MobileAlertListItem;
  session: import('@veyviz/mobile-runtime').AuthSession | null;
}) {
  const preview = privatePreviewReference(props.alert);
  if (preview && props.session) {
    return (
      <PrivateAlertImage
        accessibilityLabel={`${props.alert.title} protected evidence thumbnail`}
        alertId={props.alert.alertId}
        path={preview.path}
        session={props.session}
        style={styles.thumbnail}
      />
    );
  }
  const processing = props.alert.evidence.state === 'processing';
  return (
    <View style={styles.noThumbnail}>
      <MaterialIcons
        color={colors.textSecondary}
        name={processing ? 'hourglass-empty' : 'image-not-supported'}
        size={20}
      />
      <Text numberOfLines={3} style={styles.noThumbnailText}>
        {processing ? 'Evidence processing' : 'No still evidence'}
      </Text>
    </View>
  );
}

function FilterInput(props: {
  label: string;
  placeholder?: string;
  value?: string;
  onChange(value: string): void;
}) {
  return (
    <View style={styles.filterField}>
      <Text style={styles.filterLabel}>{props.label.toUpperCase()}</Text>
      <TextInput
        accessibilityLabel={props.label}
        onChangeText={props.onChange}
        placeholder={props.placeholder ?? props.label}
        placeholderTextColor={colors.outline}
        selectionColor={colors.primary}
        style={styles.filterInput}
        value={props.value ?? ''}
      />
    </View>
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
      <Text style={styles.filterLabel}>{props.label.toUpperCase()}</Text>
      <View style={styles.filterRow}>
        {props.options.map((option) => {
          const selected = option.id === props.value;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => props.onSelect(selected ? undefined : option.id)}
              style={({ pressed }) => [
                styles.choice,
                selected && styles.choiceSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text numberOfLines={1} style={[styles.choiceText, selected && styles.choiceTextOn]}>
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
  applyButton: {
    alignItems: 'center',
    backgroundColor: colors.primaryContainer,
    borderColor: colors.primaryContainer,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.md,
  },
  applyText: { ...typography.label, color: colors.onPrimaryContainer, fontWeight: '700' },
  centered: { justifyContent: 'center', padding: spacing.md },
  choice: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
  },
  choiceSelected: { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.primary },
  choiceText: { ...typography.label, color: colors.onSurfaceVariant },
  choiceTextOn: { color: colors.primary, fontWeight: '700' },
  container: { backgroundColor: colors.surfaceContainerLowest, flex: 1 },
  errorText: { ...typography.body, color: colors.error },
  filterField: { flex: 1, gap: spacing.xs, minWidth: 0 },
  filterGroup: { gap: spacing.xs },
  filterInput: {
    ...typography.body,
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    color: colors.onSurface,
    minHeight: dimensions.minimumTouchTarget,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  filterLabel: { ...typography.label, color: colors.textSecondary, fontSize: 10 },
  filterPanel: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.sm,
    marginBottom: spacing.sm,
    marginHorizontal: spacing.md,
    padding: spacing.sm,
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  listContent: { padding: spacing.md, paddingBottom: spacing.xl },
  listGap: { height: spacing.sm },
  noThumbnail: {
    alignItems: 'center',
    flex: 1,
    gap: spacing.xs,
    justifyContent: 'center',
    padding: spacing.xs,
  },
  noThumbnailText: {
    ...typography.label,
    color: colors.textSecondary,
    fontSize: 10,
    textAlign: 'center',
  },
  pressed: { opacity: 0.76 },
  search: {
    ...typography.body,
    color: colors.onSurface,
    flex: 1,
    minHeight: dimensions.minimumTouchTarget,
    padding: 0,
  },
  searchRow: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  thumbnail: { borderRadius: 0, height: '100%', width: '100%' },
  timeRow: { flexDirection: 'row', gap: spacing.xs },
});

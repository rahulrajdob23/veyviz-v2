import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import type { CanonicalCamera, CanonicalSite, CanonicalZone } from '@veyviz/mobile-runtime';
import { api } from '../../../app/runtime';
import { useMobileSession } from '../../providers/SessionProvider';
import { useSelectedScope } from '../../providers/ScopeProvider';
import {
  DEFAULT_LNPR_FILTERS,
  LNPR_PAGE_SIZE,
  activeLnprFilterCount,
  boundedPlateSearch,
  buildLnprLocationIndex,
  humanizeLnpr,
  lnprFailureMessage,
  lnprVisitDestination,
  presentLnprVisit,
  toOwnerLnprFilters,
  type LnprFilterState,
  type LnprVisitPresentation,
} from './lnprPolicy';

type References = {
  site: CanonicalSite | undefined;
  cameras: CanonicalCamera[];
  zones: CanonicalZone[];
};
type State =
  | { status: 'loading'; rows: LnprVisitPresentation[]; page: number }
  | {
      status: 'ready';
      rows: LnprVisitPresentation[];
      page: number;
      hasMore: boolean;
      total?: number;
      rejected: number;
      references: References;
    }
  | { status: 'error'; rows: LnprVisitPresentation[]; page: number; message: string };

export function LnprListScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [filters, setFilters] = React.useState<LnprFilterState>(DEFAULT_LNPR_FILTERS);
  const [draft, setDraft] = React.useState<LnprFilterState>(DEFAULT_LNPR_FILTERS);
  const [searchText, setSearchText] = React.useState('');
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [state, setState] = React.useState<State>({ status: 'loading', rows: [], page: 1 });
  const requestSequence = React.useRef(0);

  const load = React.useCallback(
    async (page = 1, append = false) => {
      if (session.status !== 'authenticated' || !scope.siteId) {
        setState({
          status: 'error',
          rows: [],
          page: 1,
          message: 'Select an available site to view license plate activity.',
        });
        return;
      }
      const sequence = ++requestSequence.current;
      const previous = state.rows;
      setState({ status: 'loading', rows: append ? previous : [], page });
      const [visitsResult, camerasResult, zonesResult] = await Promise.all([
        api.getLnprVisits(session.session, scope.siteId, page, toOwnerLnprFilters(filters)),
        api.getCameras(session.session, scope.siteId),
        api.listZones(session.session),
      ]);
      if (sequence !== requestSequence.current) return;
      if (!visitsResult.ok) {
        setState({
          status: 'error',
          rows: append ? previous : [],
          page,
          message: lnprFailureMessage(visitsResult.error),
        });
        return;
      }
      const references: References = {
        site: scope.sites.find((site) => site.id === scope.siteId),
        cameras: camerasResult.ok ? camerasResult.data : [],
        zones: zonesResult.ok
          ? zonesResult.data.filter((zone) => !zone.siteId || zone.siteId === scope.siteId)
          : [],
      };
      const index = buildLnprLocationIndex(references);
      const accepted = visitsResult.data.flatMap((visit) => {
        const row = presentLnprVisit(visit, index);
        return row ? [row] : [];
      });
      const rows = distinctVisits([...(append ? previous : []), ...accepted]);
      const total =
        typeof visitsResult.meta.total === 'number' && visitsResult.meta.total >= 0
          ? Math.floor(visitsResult.meta.total)
          : undefined;
      setState({
        status: 'ready',
        rows,
        page,
        hasMore:
          total === undefined ? visitsResult.data.length === LNPR_PAGE_SIZE : rows.length < total,
        total,
        rejected: visitsResult.data.length - accepted.length,
        references,
      });
    },
    [filters, scope.siteId, scope.sites, session, state.rows],
  );

  React.useEffect(() => {
    void load();
    return () => {
      requestSequence.current += 1;
    };
    // Loading is intentionally keyed to scope and applied filters, not the result rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, scope.siteId, session.status]);

  const clearAll = () => {
    setDraft(DEFAULT_LNPR_FILTERS);
    setFilters(DEFAULT_LNPR_FILTERS);
    setSearchText('');
    setFiltersOpen(false);
  };
  const references = state.status === 'ready' ? state.references : undefined;
  const cameraOptions = humanCameraOptions(references?.cameras ?? []);
  const zoneOptions = humanZoneOptions(references?.zones ?? []);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.eyebrow}>LICENSE PLATE RECOGNITION</Text>
          <Text style={styles.header}>Plate visits</Text>
          <Text style={styles.scope}>
            {scope.sites.find((site) => site.id === scope.siteId)?.name ?? 'Selected site'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setDraft(filters);
            setFiltersOpen((open) => !open);
          }}
          style={styles.filterButton}
        >
          <Text style={styles.filterButtonText}>
            Filters
            {activeLnprFilterCount(filters) ? ' (' + activeLnprFilterCount(filters) + ')' : ''}
          </Text>
        </Pressable>
      </View>

      <View style={styles.searchRow}>
        <TextInput
          accessibilityLabel="Search plate visits"
          autoCapitalize="characters"
          onChangeText={(value) => setSearchText(boundedPlateSearch(value))}
          onSubmitEditing={() =>
            setFilters((current) => ({ ...current, search: searchText.trim() }))
          }
          placeholder="Search plate"
          placeholderTextColor="#667482"
          returnKeyType="search"
          style={styles.search}
          value={searchText}
        />
        <Pressable
          accessibilityRole="button"
          onPress={() => setFilters((current) => ({ ...current, search: searchText.trim() }))}
          style={styles.searchButton}
        >
          <Text style={styles.searchButtonText}>Search</Text>
        </Pressable>
      </View>

      {filtersOpen ? (
        <ScrollView contentContainerStyle={styles.filterPanel} style={styles.filterPanelScroll}>
          <FilterSection label="Disposition">
            {['unreviewed', 'escalated', 'resolved'].map((value) => (
              <Choice
                key={value}
                label={humanizeLnpr(value)}
                selected={draft.disposition === value}
                onPress={() =>
                  setDraft((current) => ({
                    ...current,
                    disposition: current.disposition === value ? undefined : value,
                  }))
                }
              />
            ))}
          </FilterSection>
          <FilterSection label="Time">
            {(['24h', '7d', '30d', 'all'] as const).map((value) => (
              <Choice
                key={value}
                label={value === 'all' ? 'All available' : value}
                selected={draft.period === value}
                onPress={() => setDraft((current) => ({ ...current, period: value }))}
              />
            ))}
          </FilterSection>
          {cameraOptions.length ? (
            <FilterSection label="Camera">
              {cameraOptions.map((camera) => (
                <Choice
                  key={camera.id}
                  label={camera.name}
                  selected={draft.cameraResourceId === camera.id}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      cameraResourceId:
                        current.cameraResourceId === camera.id ? undefined : camera.id,
                    }))
                  }
                />
              ))}
            </FilterSection>
          ) : null}
          {zoneOptions.length ? (
            <FilterSection label="Zone">
              {zoneOptions.map((zone) => (
                <Choice
                  key={zone.id}
                  label={zone.name}
                  selected={draft.zoneId === zone.id}
                  onPress={() =>
                    setDraft((current) => ({
                      ...current,
                      zoneId: current.zoneId === zone.id ? undefined : zone.id,
                    }))
                  }
                />
              ))}
            </FilterSection>
          ) : null}
          <FilterSection label="Sort">
            <Choice
              label={draft.order === 'occurredAt_desc' ? 'Newest first' : 'Oldest first'}
              selected
              onPress={() =>
                setDraft((current) => ({
                  ...current,
                  order: current.order === 'occurredAt_desc' ? 'occurredAt_asc' : 'occurredAt_desc',
                }))
              }
            />
          </FilterSection>
          <View style={styles.filterActions}>
            <Pressable accessibilityRole="button" onPress={clearAll} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Clear</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setFilters(draft);
                setFiltersOpen(false);
              }}
              style={styles.applyButton}
            >
              <Text style={styles.applyButtonText}>Apply</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : null}

      {state.status === 'loading' && !state.rows.length ? (
        <Centered>
          <ActivityIndicator color="#4FE08C" />
          <Text style={styles.stateText}>Loading plate visits.</Text>
        </Centered>
      ) : state.status === 'error' && !state.rows.length ? (
        <Centered>
          <Text style={styles.errorText}>{state.message}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void load()}
            style={styles.applyButton}
          >
            <Text style={styles.applyButtonText}>Retry</Text>
          </Pressable>
        </Centered>
      ) : (
        <FlatList
          contentContainerStyle={styles.list}
          data={state.rows}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={state.status === 'loading'}
              onRefresh={() => void load(1)}
              tintColor="#4FE08C"
            />
          }
          ListHeaderComponent={
            <>
              <Text style={styles.resultCount}>
                {state.status === 'ready' && state.total !== undefined
                  ? state.rows.length + ' of ' + state.total + ' visits'
                  : state.rows.length + (state.rows.length === 1 ? ' visit' : ' visits')}
              </Text>
              {state.status === 'error' ? (
                <Text style={styles.errorText}>{state.message}</Text>
              ) : null}
              {state.status === 'ready' && state.rejected ? (
                <Text style={styles.partialText}>Some visits are temporarily unavailable.</Text>
              ) : null}
            </>
          }
          ListEmptyComponent={
            <Centered>
              <Text style={styles.stateTitle}>No matching visits</Text>
              <Text style={styles.stateText}>Try changing the current search or filters.</Text>
            </Centered>
          }
          ListFooterComponent={
            state.status === 'ready' && state.hasMore ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void load(state.page + 1, true)}
                style={styles.moreButton}
              >
                <Text style={styles.moreButtonText}>Load more</Text>
              </Pressable>
            ) : null
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(lnprVisitDestination(item.id))}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              <View style={styles.cardTop}>
                <Text style={[styles.plate, !item.plateAvailable && styles.unavailable]}>
                  {item.plate}
                </Text>
                <Text style={styles.disposition}>
                  {humanizeLnpr(item.disposition ?? item.status)}
                </Text>
              </View>
              <Text style={styles.location}>{locationLabel(item)}</Text>
              <View style={styles.cardMeta}>
                <Text style={styles.metadata}>{formatTime(item.occurredAt)}</Text>
                {item.direction ? (
                  <Text style={styles.metadata}>{humanizeLnpr(item.direction)}</Text>
                ) : null}
              </View>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

function FilterSection(props: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.filterSection}>
      <Text style={styles.filterLabel}>{props.label}</Text>
      <View style={styles.choiceRow}>{props.children}</View>
    </View>
  );
}
function Choice(props: { label: string; selected: boolean; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      style={[styles.choice, props.selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceText, props.selected && styles.choiceTextSelected]}>
        {props.label}
      </Text>
    </Pressable>
  );
}
function Centered(props: { children: React.ReactNode }) {
  return <View style={styles.centered}>{props.children}</View>;
}
function distinctVisits(rows: LnprVisitPresentation[]) {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}
function humanCameraOptions(cameras: CanonicalCamera[]) {
  return cameras.flatMap((camera) => {
    const p0 = asRecord(camera.mobileP0);
    const identity = asRecord(p0?.identity);
    const location = asRecord(p0?.location);
    const id = text(identity?.resourceId) ?? text(camera.id);
    const name = text(location?.cameraName) ?? text(camera.name);
    return id && name && name !== id && name !== camera.cameraId ? [{ id, name }] : [];
  });
}
function humanZoneOptions(zones: CanonicalZone[]) {
  return zones.flatMap((zone) => {
    const name = text(zone.name);
    return name && name !== zone.id ? [{ id: zone.id, name }] : [];
  });
}
function locationLabel(item: LnprVisitPresentation) {
  return [
    item.location.cameraName,
    item.location.zoneName,
    item.location.floorName,
    item.location.siteName,
  ]
    .filter(Boolean)
    .join(' ? ');
}
function formatTime(value?: string) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable';
}
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#080C10', paddingHorizontal: 16, paddingTop: 14 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eyebrow: { color: '#4FE08C', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  header: { color: '#F3F7F8', fontSize: 28, fontWeight: '800', marginTop: 2 },
  scope: { color: '#94A2AD', fontSize: 13, marginTop: 2 },
  filterButton: {
    borderColor: '#33414C',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  filterButtonText: { color: '#65E9A0', fontWeight: '800' },
  searchRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  search: {
    backgroundColor: '#121920',
    borderColor: '#293640',
    borderRadius: 11,
    borderWidth: 1,
    color: '#F3F7F8',
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 13,
  },
  searchButton: {
    backgroundColor: '#45DE8A',
    borderRadius: 10,
    justifyContent: 'center',
    paddingHorizontal: 15,
  },
  searchButtonText: { color: '#062013', fontWeight: '900' },
  filterPanelScroll: { flexGrow: 0, maxHeight: 360, marginTop: 10 },
  filterPanel: {
    backgroundColor: '#111820',
    borderColor: '#293640',
    borderRadius: 14,
    borderWidth: 1,
    gap: 13,
    padding: 13,
  },
  filterSection: { gap: 7 },
  filterLabel: { color: '#D7E0E5', fontSize: 12, fontWeight: '800' },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  choice: {
    borderColor: '#33414C',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  choiceSelected: { backgroundColor: '#173624', borderColor: '#4FE08C' },
  choiceText: { color: '#AAB6BE', fontSize: 12, fontWeight: '700' },
  choiceTextSelected: { color: '#75F0AA' },
  filterActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9 },
  secondaryButton: { paddingHorizontal: 15, paddingVertical: 10 },
  secondaryButtonText: { color: '#C0CBD2', fontWeight: '800' },
  applyButton: {
    backgroundColor: '#45DE8A',
    borderRadius: 9,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  applyButtonText: { color: '#062013', fontWeight: '900' },
  list: { paddingBottom: 28, paddingTop: 11 },
  resultCount: { color: '#94A2AD', fontSize: 12, marginBottom: 9 },
  card: {
    backgroundColor: '#111820',
    borderColor: '#25313A',
    borderRadius: 14,
    borderWidth: 1,
    gap: 7,
    marginBottom: 10,
    padding: 14,
  },
  pressed: { opacity: 0.72 },
  cardTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  plate: { color: '#F3F7F8', fontSize: 21, fontWeight: '900', letterSpacing: 1.2 },
  unavailable: { color: '#86939D', fontSize: 15, letterSpacing: 0 },
  disposition: {
    backgroundColor: '#1A2B22',
    borderRadius: 12,
    color: '#73EFA8',
    fontSize: 10,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  location: { color: '#C4CDD3', fontSize: 13 },
  cardMeta: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  metadata: { color: '#8F9CA6', fontSize: 12 },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 190,
    padding: 25,
    gap: 10,
  },
  stateTitle: { color: '#EFF4F6', fontSize: 18, fontWeight: '800' },
  stateText: { color: '#96A2AC', textAlign: 'center' },
  errorText: { color: '#FFB6B6', textAlign: 'center', marginBottom: 8 },
  partialText: { color: '#F0C975', fontSize: 12, marginBottom: 9 },
  moreButton: { alignItems: 'center', padding: 16 },
  moreButtonText: { color: '#65E9A0', fontWeight: '900' },
});

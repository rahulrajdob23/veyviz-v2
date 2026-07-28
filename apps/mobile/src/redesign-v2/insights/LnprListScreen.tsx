// apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx
//
// F5 LNPR list. Copy is verbatim from
// docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md, section
// "## F5 LNPR list". Pure props, no self-fetching - same contract as
// InsightsHomeScreen (this tab's F1) and AlertsListScreen/LiveGridScreen: the
// owning navigator (a sibling task) fetches getLnprVisits and passes the
// already-projected result down. Search and the All/Watchlist/Unknown/Known
// tab are local UI state - they only ever narrow the page already on screen,
// they never imply a second fetch, so a capped page's own truncation banner
// (via ResourceBoundary) still reads honestly.
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  ResourceBoundary,
  StatusPill,
  TextField,
  type StatusTone,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { InsightsButton } from './InsightsOverlay';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import {
  formatLnprOccurredAt,
  LNPR_DISPOSITION_PRESENTATION,
  type LnprDisposition,
  type ProjectedVehicleVisit,
} from './lnprProjection';

export type LnprFilterTab = 'all' | 'watchlist' | 'unknown' | 'known';

const FILTER_TABS: { key: LnprFilterTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'watchlist', label: 'Watchlist' },
  { key: 'unknown', label: 'Unknown' },
  { key: 'known', label: 'Known' },
];

// A per-disposition icon. LNPR_DISPOSITION_PRESENTATION (lnprProjection.ts,
// a sibling task's file - imported, never edited) already gives the tone and
// the design's own label; only the icon is added here.
const DISPOSITION_ICON: Record<LnprDisposition, string> = {
  watchlist: 'flag',
  unknown: 'warning',
  known: 'check-circle',
};

// `disposition === null` is a real, distinct state from the classified
// "Unknown" tab: it means this row's own disposition field could not be read
// at all (lnprProjection.ts's normalizeDisposition), not that the vehicle was
// classified as unknown. It gets its own neutral, dash-labelled presentation
// so the two are never conflated. Exported so VehicleVisitDetailScreen (F6)
// renders the exact same pill for the exact same visit.
export function presentDisposition(disposition: LnprDisposition | null): {
  tone: StatusTone;
  icon: string;
  label: string;
} {
  if (!disposition) return { tone: 'neutral', icon: 'help-outline', label: '—' };
  const presentation = LNPR_DISPOSITION_PRESENTATION[disposition];
  return {
    tone: presentation.tone,
    icon: DISPOSITION_ICON[disposition],
    label: presentation.label,
  };
}

function matchesTab(visit: ProjectedVehicleVisit, tab: LnprFilterTab): boolean {
  return tab === 'all' || visit.disposition === tab;
}

function matchesSearch(visit: ProjectedVehicleVisit, query: string): boolean {
  if (!query) return true;
  return Boolean(visit.plateText?.toLowerCase().includes(query));
}

export function LnprListScreen({
  state,
  onOpenVisit,
  onRetry,
  onReauthenticate,
}: {
  state: ResourceState<ProjectedVehicleVisit[]> & { refreshing?: boolean };
  onOpenVisit: (visit: ProjectedVehicleVisit) => void;
  onRetry: () => void;
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<LnprFilterTab>('all');

  const visits = state.data ?? [];
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return visits.filter((visit) => matchesTab(visit, tab) && matchesSearch(visit, query));
  }, [visits, tab, search]);

  return (
    /* "Number plates" is the design's own heading for this screen
       (Veyviz Mobile v2.dc.html line 415); "LNPR" is an acronym the design
       system's language rule keeps off screen. */
    <AppShell title="Number plates">
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        <Text
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: theme.fontSize.title,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          Plate activity
        </Text>

        {/* Search, then Insights, then Filter, in one row - the design draws
            this exact trio on Plates (prototype line 437) and Live. Filter is
            screen D4, which no plan has built, so it is not faked here. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
          <View style={{ flex: 1 }}>
            <TextField label="Search a plate number" onChangeText={setSearch} value={search} />
          </View>
          <InsightsButton />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
          {FILTER_TABS.map((option) => {
            const active = option.key === tab;
            return (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                key={option.key}
                onPress={() => setTab(option.key)}
                style={({ pressed }) => ({
                  backgroundColor: active ? theme.color.primary : theme.color.surface,
                  borderColor: active ? theme.color.primary : theme.color.border,
                  borderRadius: theme.radius.pill,
                  borderWidth: 1,
                  justifyContent: 'center',
                  minHeight: theme.touch.minimum,
                  opacity: pressed ? 0.9 : 1,
                  paddingHorizontal: theme.spacing.md,
                })}
              >
                <Text
                  style={{
                    color: active ? theme.color.surface : theme.color.text2,
                    fontFamily: theme.fontFamily.semibold,
                    fontSize: theme.fontSize.label,
                    fontWeight: theme.fontWeight.semibold,
                  }}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <ResourceBoundary
          emptyBody="Once a vehicle is read at a gate camera, it appears here."
          emptyTitle="No plate activity yet"
          onReauthenticate={onReauthenticate}
          onRetry={onRetry}
          state={state}
        >
          {() => (
            <View style={{ gap: theme.spacing.xs }}>
              {filtered.map((visit) => (
                <LnprRow key={visit.id} onPress={onOpenVisit} visit={visit} />
              ))}
              {filtered.length === 0 ? (
                <Text
                  style={{
                    color: theme.color.text2,
                    fontFamily: theme.fontFamily.regular,
                    fontSize: theme.fontSize.body,
                  }}
                >
                  {search.trim()
                    ? `No plates match "${search.trim()}".`
                    : 'No plates match this filter.'}
                </Text>
              ) : null}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}

function LnprRow({
  visit,
  onPress,
}: {
  visit: ProjectedVehicleVisit;
  onPress: (visit: ProjectedVehicleVisit) => void;
}) {
  const theme = useTheme();
  const disposition = presentDisposition(visit.disposition);
  const time = formatLnprOccurredAt(visit.occurredAt);
  const direction = visit.direction ?? '—';
  const where = visit.where || '—';
  const plate = visit.plateText ?? '—';

  return (
    <Pressable
      accessibilityLabel={[plate, where, direction, time].join('. ')}
      accessibilityRole="button"
      onPress={() => onPress(visit)}
      style={({ pressed }) => ({
        backgroundColor: theme.color.surface,
        borderColor: theme.color.border,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        gap: theme.spacing.xxs,
        minHeight: theme.touch.minimum,
        padding: theme.spacing.md,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
        {/* Plate numbers use a monospace treatment (DESIGN_SYSTEM.md, "Type"). */}
        <Text
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.mono,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
            letterSpacing: 1,
          }}
        >
          {plate}
        </Text>
        <StatusPill icon={disposition.icon} label={disposition.label} tone={disposition.tone} />
      </View>
      <Text
        style={{
          color: theme.color.text2,
          fontFamily: theme.fontFamily.medium,
          fontSize: theme.fontSize.label,
        }}
      >
        {where}
      </Text>
      <Text
        style={{
          color: theme.color.text3,
          fontFamily: theme.fontFamily.regular,
          fontSize: theme.fontSize.caption,
        }}
      >
        {`${direction} · ${time}`}
      </Text>
    </Pressable>
  );
}

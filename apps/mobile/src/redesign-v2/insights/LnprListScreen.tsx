import { insightsT, type InsightsTranslator, visitDirection } from './insightsTranslation';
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
import { useTranslation } from 'react-i18next';
import { useAppLanguage } from '../i18n';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import {
  AppShell,
  Icon,
  LoadMoreFooter,
  ResourceBoundary,
  StaleNotice,
  StatusPill,
  type StatusTone,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import { InsightsButton } from './InsightsOverlay';
import type { ProjectedPlateSummary } from './analyticsProjection';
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
  { key: 'all', label: 'plates.filter.all' },
  { key: 'watchlist', label: 'plates.filter.watchlist' },
  { key: 'unknown', label: 'plates.filter.unknown' },
  { key: 'known', label: 'plates.filter.known' },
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
// classified as unknown. It gets its own neutral, explanatory presentation
// so the two are never conflated. Exported so VehicleVisitDetailScreen (F6)
// renders the exact same pill for the exact same visit.
export function presentDisposition(disposition: LnprDisposition | null, tx: InsightsTranslator = insightsT): {
  tone: StatusTone;
  icon: string;
  label: string;
} {
  if (!disposition) return { tone: 'neutral', icon: 'help-outline', label: tx('plates.dispositionMissing') };
  const presentation = LNPR_DISPOSITION_PRESENTATION[disposition];
  return {
    tone: presentation.tone,
    icon: DISPOSITION_ICON[disposition],
    label: tx(`plates.filter.${disposition}`),
  };
}

// A number plate is personal data (context/CURRENT_TASK.md's standing
// constraint: "masking is the default, last 2 characters only"). This list is
// a glance-past surface - nobody taps a row before reading it - so it should
// not be less careful with somebody's actual registration than it already is
// with the watchlist confidence figure it withholds outright. Only the final
// two characters of the whole plate stay legible; every other character is
// masked, in every space-separated group (e.g. a leading state code), with no
// exemption for a short plate - a 3-character plate reveals one bullet plus
// its own last two, never the whole thing. Space grouping is kept so the
// shape still reads as a plate rather than a redacted blob. The unmasked
// value still travels with the visit object into onOpenVisit, so
// VehicleVisitDetailScreen (a sibling task) is where a reveal control
// belongs - never here.
function maskToLastTwo(value: string): string {
  if (value.length <= 2) return value; // nothing left to mask without hiding the allowed reveal
  return `${'•'.repeat(value.length - 2)}${value.slice(-2)}`;
}

export function maskPlateForList(plate: string): string {
  const trimmed = plate.trim();
  const groups = trimmed.split(' ');
  if (groups.length === 1) return maskToLastTwo(trimmed);
  const lastIndex = groups.length - 1;
  return groups
    .map((group, index) => (index === lastIndex ? maskToLastTwo(group) : '•'.repeat(group.length)))
    .join(' ');
}

function matchesTab(visit: ProjectedVehicleVisit, tab: LnprFilterTab): boolean {
  return tab === 'all' || visit.disposition === tab;
}

export function LnprListScreen({
  state,
  onOpenVisit,
  onRetry,
  onReauthenticate,
  onSearchChange = () => undefined,
  scopeLabel,
  search = '',
  summary,
  summaryScope,
  summaryWindow,
  onLoadMore,
  hasMore = false,
}: {
  state: ResourceState<ProjectedVehicleVisit[]> & { refreshing?: boolean; moreFailed?: boolean };
  onLoadMore?: () => void;
  hasMore?: boolean;
  onOpenVisit: (visit: ProjectedVehicleVisit) => void;
  onRetry: () => void;
  onReauthenticate?: () => void;
  // Owned by the navigator, not this screen: a plate the owner typed can sit
  // outside the fifty rows already fetched, so the navigator has to re-ask
  // the server rather than this screen grepping what it was handed. See
  // PlatesNavigator's useVehicleVisits. Optional so a caller with nothing to
  // search (a test fixture, a static preview) can leave both off.
  onSearchChange?: (value: string) => void;
  search?: string;
  // Which sites the list covers, in words. Optional: a caller that cannot say
  // shows no subtitle rather than an identifier or a guess.
  scopeLabel?: string | null;
  // The design's header counts. Optional and null-tolerant for the same reason:
  // if the summary request failed there is no card, never a zero.
  summary?: ProjectedPlateSummary | null;
  // Which sites the counts cover, when that is narrower than the list beneath
  // them. The counts come from an endpoint that answers one site at a time while
  // the list can be all-sites, and an undisclosed narrowing is a wrong number.
  summaryScope?: string | null;
  summaryWindow?: string;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const [tab, setTab] = useState<LnprFilterTab>('all');

  // The search itself already happened - `state.data` is the server's own
  // answer for `search`, not the unfiltered fleet - so only the disposition
  // tab, a purely local narrowing, is left to apply here.
  const visits = state.data ?? [];
  const filtered = useMemo(() => visits.filter((visit) => matchesTab(visit, tab)), [visits, tab]);
  const isStale = state.status === 'stale' || state.stale === true;

  return (
    /* "Number plates" is the design's own heading for this screen
       (Veyviz Mobile v2.dc.html line 415); "LNPR" is an acronym the design
       system's language rule keeps off screen. AppShell/TopBar already
       prints that title above this scroll view - a second, bigger "Plate
       activity" heading here used to repeat it, which is why every other tab
       (Live, Alerts) only ever shows the one screen name. `scopeLabel` used to
       be redrawn here too, but for a root-tab screen like this one TopBar
       already renders ScopeSelector, whose own button text *is* that same
       scope name ("All sites" or the chosen site) - printing it again below
       was the list repeating a control that was already on screen, not a
       second, separable piece of information. The prop stays (still read by
       PlatesNavigator) for whichever caller wants it for something other than
       a visible duplicate - e.g. a future accessibility summary - but nothing
       here renders it. */
    <AppShell title={tx('plates.title')}>
      {/* Pinned above the scroller, not left inside ResourceBoundary further
          down (hideStaleNotice below): a plate list is read one row at a
          time, and the warning that the whole page might be old must not
          scroll away the moment the owner reaches the rows it is about. */}
      {isStale ? (
        <View style={{ paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.xs }}>
          <StaleNotice state={state} />
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={refreshControl}
      >
        {summary ? (
          <PlateSummaryCard scope={summaryScope} summary={summary} window={summaryWindow} />
        ) : null}

        {/* Search, then Insights, then Filter, in one row - the design draws
            this exact trio on Plates (prototype line 437) and Live. Filter is
            screen D4, which no plan has built, so it is not faked here.

            This is not the form TextField the auth screens use. The design
            draws a search box: a magnifier, then the instruction inside the
            box as placeholder text, no caption above it (prototype line 437 -
            a filled `surface2` pill, not a bordered labelled field). Passing
            TextField an empty label got the shape roughly right but left the
            input with an empty accessibility label, so a screen reader
            announced an unnamed text box; the magnifier also has to come from
            somewhere, and TextField has no slot for one. Both are fixed by
            drawing the box here. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
          <View
            style={{
              alignItems: 'center',
              backgroundColor: theme.color.surface2,
              borderRadius: theme.radius.md,
              flex: 1,
              flexDirection: 'row',
              gap: theme.spacing.xs,
              minHeight: theme.touch.minimum,
              paddingHorizontal: theme.spacing.sm,
            }}
          >
            <Icon color={theme.color.text3} name="search" size={18} />
            <TextInput
              accessibilityLabel={tx('plates.search')}
              autoCapitalize="characters"
              autoCorrect={false}
              onChangeText={onSearchChange}
              placeholder={tx('plates.search')}
              placeholderTextColor={theme.color.text3}
              style={{
                writingDirection: 'ltr',
                textAlign: 'left',
                color: theme.color.text,
                flex: 1,
                fontFamily: theme.fontFamily.regular,
                fontSize: theme.fontSize.body,
              }}
              value={search}
            />
          </View>
          <InsightsButton />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
          {FILTER_TABS.map((option) => {
            const active = option.key === tab;
            return (
              <Pressable
                accessibilityLabel={tx(option.label)}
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
                  {tx(option.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <ResourceBoundary
          emptyBody={
            search.trim()
              ? hasMore ? tx('plates.moreMatches') : tx('plates.noMatches')
              : tab !== 'all'
                ? tx('plates.noMatchingLoaded')
                : tx('plates.emptyBody')
          }
          emptyTitle={search.trim() || tab !== 'all' ? tx('plates.noMatchingTitle') : tx('plates.emptyTitle')}
          onReauthenticate={onReauthenticate}
          onRetry={onRetry}
          state={state}
          // Said once already, pinned above the scroller - see the render
          // just under AppShell's opening tag.
          hideStaleNotice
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
                  {/* The typed registration is deliberately not echoed back.
                      It is still sitting in the box directly above, and every
                      plate this screen prints is masked - quoting the full
                      one the owner typed would put the only unmasked
                      registration on the screen inside the failure message. */}
                  {tx('plates.noMatchingLoaded')}
                </Text>
              ) : null}
            </View>
          )}
        </ResourceBoundary>
        {tab !== 'all' ? <Text style={{ color: theme.color.text2 }}>{tx('plates.filterLoaded')}</Text> : null}
        <LoadMoreFooter hasMore={hasMore} moreFailed={state.moreFailed === true} loading={state.refreshing === true} label={tx('plates.showOlder')} failureMessage={tx('plates.olderFailed')} onPress={onLoadMore} />
      </ScrollView>
    </AppShell>
  );
}

// The design's stat card above the list: one big total, a caption naming what
// it counts, and the window it covers (Veyviz Mobile v2.dc.html line 424).
// Two things the design draws here are deliberately absent - the seven-day
// trend bar and the "↑ 6% vs last week" delta. There is no previous-window
// figure anywhere on the wire, so the delta cannot be computed from anything
// true, and a green percentage nobody can source is worse than no percentage.
function PlateSummaryCard({
  summary,
  scope,
  window,
}: {
  summary: ProjectedPlateSummary;
  scope?: string | null;
  window?: string;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  if (!summary.headline && !summary.caption) return null;
  return (
    <View
      style={{
        alignItems: 'flex-start',
        backgroundColor: theme.color.surface,
        borderColor: theme.color.border,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        flexDirection: 'row',
        gap: theme.spacing.xs,
        justifyContent: 'space-between',
        padding: theme.spacing.md,
      }}
    >
      <View style={{ flexShrink: 1, gap: theme.spacing.xxs }}>
        {summary.headline ? (
          <Text
            accessibilityLabel={tx('plates.readsA11y', { value: summary.headline })}
            style={{
              color: theme.color.text,
              fontFamily: theme.fontFamily.heavy,
              fontSize: theme.fontSize.display,
              fontVariant: ['tabular-nums'],
              fontWeight: theme.fontWeight.heavy,
              lineHeight: theme.lineHeight.display,
            }}
          >
            {summary.headline}
          </Text>
        ) : null}
        {summary.caption ? (
          <Text
            style={{
              color: theme.color.text2,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.label,
            }}
          >
            {summary.caption}
          </Text>
        ) : null}
        {/* Sits with the figures, not with the screen subtitle above, because it
            is only true of these counts - the list below really does cover every
            site the subtitle names. */}
        {scope ? (
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.caption,
            }}
          >
            {scope}
          </Text>
        ) : null}
      </View>
      {window ? (
        <Text
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.semibold,
            fontSize: theme.fontSize.caption,
          }}
        >
          {window}
        </Text>
      ) : null}
    </View>
  );
}

function LnprRow({
  visit,
  onPress,
}: {
  visit: ProjectedVehicleVisit;
  onPress: (visit: ProjectedVehicleVisit) => void;
}) {
  const { t: tx } = useTranslation('insights');
  const { language, locale } = useAppLanguage();
  const theme = useTheme();
  const disposition = presentDisposition(visit.disposition, tx);
  const time = formatLnprOccurredAt(visit.occurredAt, locale, tx);
  const direction = visitDirection(visit.direction, tx);
  const where = visit.where || '—';
  const plate = visit.plateText ? maskPlateForList(visit.plateText) : '—';
  // The visual plate is a bullet-filled string - correct to look at, but a
  // screen reader reading it character by character says "bullet bullet
  // bullet" and nothing about the vehicle. The spoken form names only the
  // legible tail (the same two characters printed) or says outright that the
  // plate could not be read, and leads with disposition - "on the watchlist"
  // is the one fact this row exists to surface, and it was missing entirely.
  const spokenPlate = visit.plateText
    ? tx('plates.ending', { tail: language === 'ar' ? '\u2066' + visit.plateText.trim().slice(-2) + '\u2069' : visit.plateText.trim().slice(-2) })
    : tx('plates.notRead');
  const spokenLabel = [
    disposition.label,
    spokenPlate,
    where,
    direction,
    time,
  ]
    .filter((part): part is string => Boolean(part))
    .join('. ');

  return (
    <Pressable
      accessibilityLabel={spokenLabel}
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
            writingDirection: 'ltr',
            textAlign: 'left',
          }}
        >
          {plate}
        </Text>
        {visit.disposition ? <StatusPill icon={disposition.icon} label={disposition.label} tone={disposition.tone} /> : null}
      </View>
      {!visit.disposition ? (
        <Text style={{ color: theme.color.text2, fontFamily: theme.fontFamily.regular, fontSize: theme.fontSize.body }}>
          {disposition.label}
        </Text>
      ) : null}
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

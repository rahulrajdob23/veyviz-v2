// apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx
//
// F1 Insights. Built from the design source - the overlay markup at
// docs/design/mobile-v2/Veyviz Mobile v2.dc.html lines 566-685 - which draws
// operational cards, each a different shape because each answers a different
// question. People counts are a separate typed section: area readings,
// crossings and the whole-site estimate must never be blended together.
//
// What the design draws and this screen deliberately does NOT, because no field
// on MobileAnalyticsResponse carries it (see ../../services/veyvizPorts.ts):
//   - Every previous-period figure ("total · prev 12", "visits · prev 294") and
//     every delta ("↓ 18%", "↑ 6% vs last week"). There is no previous-window
//     aggregate on the wire, and a computed-looking percentage nobody can
//     source is worse than a blank.
//   - The per-category alert *type* rows and the "Top contributor: Central
//     Warehouse · Loading Bay" line. `alerts.stats` carries byType and
//     previousWindow (mobile-v1.ts:181-195) and this screen does not read them
//     yet; there is no by-location facet on the wire at all.
//   - A per-visit plate search/list (that is the Plates tab, F5) and the
//     "Mehta Group" tenant name (the scope carries ids, never a display name).
import { useTranslation } from 'react-i18next';
import { useAppLanguage } from '../i18n';
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  EmptyState,
  PrimaryButton,
  ResourceBoundary,
  SecondaryButton,
  SectionHeader,
  StaleNotice,
  StatusPill,
} from '../design-system/components';
import { useTheme, type Theme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import type {
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileOperatorSiteFactSnapshot,
} from '../../services/veyvizPorts';
import {
  analyticsEmptyReason,
  analyticsScopeNotice,
  ANALYTICS_WINDOWS,
  projectAlertAnalytics,
  projectCameraAvailability,
  projectCameraSites,
  projectCompleteness,
  projectOverview,
  projectSampledMovementTrend,
  projectTrend,
  projectVehicleActivity,
  sectionCouldNotLoad,
  updatedLabel,
  windowLabel,
  type AnalyticsSectionName,
  type AnalyticsWindow,
  type ProjectedMetric,
  type ProjectedShareGroup,
  type ProjectedTrendPoint,
} from './analyticsProjection';
import {
  insightsPeopleCopy,
  projectOperatorFacts,
  type InsightsLanguage,
  type ProjectedCrossingValue,
  type ProjectedMissingSiteEstimate,
} from './operatorFactsProjection';

// The design's own card headings, with one substitution: it writes "Vehicle
// activity (LNPR)" and the design system's language rule keeps that acronym off
// screen, so the Plates tab's own heading is used instead.
const SECTION_TITLE: Record<AnalyticsSectionName, string> = { overview: 'sampled.title', alerts: 'sections.alerts', cameras: 'sections.cameras', lpr: 'plates.title' };
const PLANNED_PANELS = ['plannedWatchlist', 'plannedComparison'];

// A stable empty map, so a screen rendered without one does not allocate a new
// map on every render and re-run the camera grouping for nothing.
const NO_SITE_NAMES: ReadonlyMap<string, string> = new Map();

function cardStyle(theme: Theme) {
  return {
    backgroundColor: theme.color.surface,
    borderColor: theme.color.border,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
  } as const;
}

function Card({
  title,
  partial,
  children,
}: {
  title: string;
  partial: boolean;
  children: React.ReactNode;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  return (
    <View style={cardStyle(theme)}>
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {title}
        </Text>
        {partial ? <StatusPill icon="info" label={tx('partial')} tone="warning" /> : null}
      </View>
      {partial ? (
        <Text
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.caption,
          }}
        >
          {tx('partialBody')}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

// One big number with its own word under it. `emphasis` is the design's coloured
// treatment for the two figures that imply a decision - a watchlist match and a
// restricted match - and never for a plain count.
function Figure({ metric }: { metric: ProjectedMetric }) {
  const theme = useTheme();
  return (
    <View style={{ minWidth: 92 }}>
      <Text
        accessibilityLabel={`${metric.label}: ${metric.value}`}
        style={{
          color: metric.emphasis ? theme.color.intel : theme.color.text,
          fontFamily: theme.fontFamily.heavy,
          fontSize: theme.fontSize.display,
          fontVariant: ['tabular-nums'],
          fontWeight: theme.fontWeight.heavy,
          lineHeight: theme.lineHeight.display,
        }}
      >
        {metric.value}
      </Text>
      <Text
        style={{
          color: theme.color.text2,
          fontFamily: theme.fontFamily.medium,
          fontSize: theme.fontSize.label,
        }}
      >
        {metric.label}
      </Text>
    </View>
  );
}

// The design's 7-bar trend row. Bar heights are a share of the tallest bar in
// the series, never of a total the response did not send, and every bar carries
// its own value in its accessibility label because a bar has no text.
// The bar track is its own fixed-height box, separate from the day labels below
// it. It used to be one box holding both: a bar's height was a percentage of
// the whole row, so the tallest bar (100%) plus its label underneath always
// summed to more than the row's own height and pushed out of the chart area -
// worse at a larger accessibility font, where the label alone could no longer
// fit in what height the bar had left it.
const TREND_BAR_TRACK_HEIGHT = 56;

function TrendBars({ points, color }: { points: ProjectedTrendPoint[]; color: string }) {
  const { language } = useAppLanguage();
  const number = (value: number) => new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-arab' : 'en').format(value);
  const theme = useTheme();
  const largest = points.reduce((max, point) => Math.max(max, point.total), 0);
  return (
    <View testID="insights-trend-chart" style={{ direction: 'ltr', gap: theme.spacing.xxs }}>
      <View
        style={{
          direction: 'ltr',
          alignItems: 'flex-end',
          flexDirection: 'row',
          gap: theme.spacing.xxs,
          height: TREND_BAR_TRACK_HEIGHT,
        }}
      >
        {points.map((point, index) => (
          <View
            accessibilityLabel={`${point.label}: ${number(point.total)}`}
            accessibilityRole="text"
            accessible
            key={`${point.label}-${index}`}
            style={{
              backgroundColor: color,
              borderRadius: theme.radius.sm,
              flex: 1,
              height: `${largest > 0 ? Math.round((point.total / largest) * 100) : 0}%`,
              minHeight: 2,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: theme.spacing.xxs }}>
        {points.map((point, index) => (
          <Text
            key={`${point.label}-label-${index}`}
            numberOfLines={1}
            style={{
              color: theme.color.text3,
              flex: 1,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.caption,
              textAlign: 'center',
            }}
          >
            {point.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

// The design's grouped breakdown: a heading, then one row per key with a bar
// showing its share of the largest row in that group. Category and severity are
// two facets of the same alerts, so they are two labelled groups - pouring them
// into one list counts every alert twice.
function ShareGroups({ groups }: { groups: ProjectedShareGroup[] }) {
  const { language } = useAppLanguage();
  const number = (value: number) => new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-arab' : 'en').format(value);
  const theme = useTheme();
  return (
    <View style={{ gap: theme.spacing.sm }}>
      {groups.map((group) => (
        <View key={group.key} style={{ gap: theme.spacing.xxs }}>
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.semibold,
              fontSize: theme.fontSize.caption,
              fontWeight: theme.fontWeight.semibold,
            }}
          >
            {group.label}
          </Text>
          {group.rows.map((row) => (
            <View
              key={row.key}
              style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.xs }}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: theme.color.text,
                  flex: 1,
                  fontFamily: theme.fontFamily.medium,
                  fontSize: theme.fontSize.label,
                }}
              >
                {row.label}
              </Text>
              <View
                style={{
                  direction: 'ltr',
                  backgroundColor: theme.color.surface2,
                  borderRadius: theme.radius.sm,
                  height: 6,
                  overflow: 'hidden',
                  width: 54,
                }}
              >
                <View
                  style={{
                    backgroundColor: theme.color.primary,
                    height: '100%',
                    width: `${Math.round(row.share * 100)}%`,
                  }}
                />
              </View>
              <Text
                accessibilityLabel={`${row.label}: ${number(row.count)}`}
                style={{
                  color: theme.color.text,
                  fontFamily: theme.fontFamily.bold,
                  fontSize: theme.fontSize.label,
                  fontVariant: ['tabular-nums'],
                  fontWeight: theme.fontWeight.bold,
                }}
              >
                {number(row.count)}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function PlannedPanel({ title, body }: { title: string; body: string }) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  return (
    <View
      style={{
        backgroundColor: theme.color.surface2,
        borderColor: theme.color.border,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
      }}
    >
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {title}
        </Text>
        <StatusPill icon="schedule" label={tx('planned')} tone="neutral" />
      </View>
      <Text
        style={{
          color: theme.color.text2,
          fontFamily: theme.fontFamily.medium,
          fontSize: theme.fontSize.body,
        }}
      >
        {body}
      </Text>
    </View>
  );
}

// The design's segmented window control (`anWinOpts`). It is above the resource
// boundary so it stays usable while the next window is still loading.
function WindowControl({
  window,
  onSelect,
}: {
  window: AnalyticsWindow;
  onSelect: (next: AnalyticsWindow) => void;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const labels = Object.fromEntries(ANALYTICS_WINDOWS.map(({ key }) => [key, windowLabel(key, tx)]));
  return (
    <View
      style={{
        backgroundColor: theme.color.surface2,
        borderRadius: theme.radius.md,
        flexDirection: 'row',
        gap: theme.spacing.xxs,
        padding: theme.spacing.xxs,
      }}
    >
      {ANALYTICS_WINDOWS.map((option) => {
        const active = option.key === window;
        return (
          <Pressable
            accessibilityLabel={labels[option.key]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            key={option.key}
            onPress={() => onSelect(option.key)}
            style={({ pressed }) => ({
              alignItems: 'center',
              backgroundColor: active ? theme.color.primary : 'transparent',
              borderRadius: theme.radius.sm,
              flex: 1,
              justifyContent: 'center',
              minHeight: theme.touch.minimum,
              opacity: pressed ? 0.9 : 1,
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
              {labels[option.key]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function stableSelectorId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function PeopleCountsMessage({
  message,
  language,
}: {
  message: string;
  language: InsightsLanguage;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={cardStyle(theme)}
      testID="insights-people-counts-message"
    >
      <Text
        style={{
          color: theme.color.text2,
          fontFamily: theme.fontFamily.medium,
          fontSize: theme.fontSize.body,
          textAlign: language === 'ar' ? 'right' : 'left',
          writingDirection: language === 'ar' ? 'rtl' : 'ltr',
        }}
      >
        {message}
      </Text>
    </View>
  );
}

function CrossingPair({
  entries,
  exits,
  language,
}: {
  entries: ProjectedCrossingValue;
  exits: ProjectedCrossingValue;
  language: InsightsLanguage;
}) {
  const theme = useTheme();
  const rtl = language === 'ar';
  return (
    <View style={{ flexDirection: 'row', gap: theme.spacing.lg }}>
      {[entries, exits].map((fact) => (
        <View key={fact.label} style={{ flex: 1 }}>
          <Text
            accessibilityLabel={`${fact.label}: ${fact.value}`}
            style={{
              color: fact.available ? theme.color.text : theme.color.text3,
              fontFamily: theme.fontFamily.bold,
              fontSize: theme.fontSize.title,
              fontVariant: ['tabular-nums'],
              fontWeight: theme.fontWeight.bold,
              textAlign: rtl ? 'right' : 'left',
              writingDirection: rtl ? 'rtl' : 'ltr',
            }}
          >
            {fact.value}
          </Text>
          <Text
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.caption,
              textAlign: rtl ? 'right' : 'left',
              writingDirection: rtl ? 'rtl' : 'ltr',
            }}
          >
            {fact.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function EstimateSetupNotice({
  language,
  message,
  testID,
}: {
  language: InsightsLanguage;
  message: string | null;
  testID: string;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  if (!message) return null;
  const copy = insightsPeopleCopy(language, tx);
  const rtl = language === 'ar';
  return (
    <View
      accessibilityRole="text"
      style={{
        backgroundColor: theme.color.warningSoft,
        borderRadius: theme.radius.md,
        padding: theme.spacing.sm,
      }}
      testID={testID}
    >
      <Text
        style={{
          color: theme.color.warning,
          fontFamily: theme.fontFamily.medium,
          fontSize: theme.fontSize.caption,
          textAlign: rtl ? 'right' : 'left',
          writingDirection: rtl ? 'rtl' : 'ltr',
        }}
      >
        {copy.setupIncomplete}. {message}
      </Text>
    </View>
  );
}

function MissingSiteEstimateCard({
  estimate,
  language,
}: {
  estimate: ProjectedMissingSiteEstimate;
  language: InsightsLanguage;
}) {
  const theme = useTheme();
  const rtl = language === 'ar';
  return (
    <View style={cardStyle(theme)} testID="insights-whole-site-estimate-unavailable">
      <View
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          gap: theme.spacing.sm,
          justifyContent: 'space-between',
        }}
      >
        <Text
          numberOfLines={2}
          style={{
            color: theme.color.text,
            flex: 1,
            fontFamily: theme.fontFamily.bold,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
            textAlign: rtl ? 'right' : 'left',
            writingDirection: rtl ? 'rtl' : 'ltr',
          }}
        >
          {estimate.label}
        </Text>
        <StatusPill icon="info" label={estimate.quality.label} tone={estimate.quality.tone} />
      </View>

      <View
        style={{
          backgroundColor: theme.color.surface2,
          borderRadius: theme.radius.md,
          gap: theme.spacing.xxs,
          padding: theme.spacing.sm,
        }}
        testID="insights-whole-site-estimate"
      >
        <Text
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.medium,
            fontSize: theme.fontSize.label,
            textAlign: rtl ? 'right' : 'left',
            writingDirection: rtl ? 'rtl' : 'ltr',
          }}
        >
          {estimate.metricLabel}
        </Text>
        <Text
          accessibilityLabel={`${estimate.metricLabel}: ${estimate.value}`}
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.heavy,
            fontSize: theme.fontSize.display,
            fontVariant: ['tabular-nums'],
            fontWeight: theme.fontWeight.heavy,
            lineHeight: theme.lineHeight.display,
            textAlign: rtl ? 'right' : 'left',
            writingDirection: rtl ? 'rtl' : 'ltr',
          }}
          testID="insights-whole-site-estimate-value"
        >
          {estimate.value}
        </Text>
        {[estimate.methodLabel, estimate.limitation].map((line) => (
          <Text
            key={line}
            style={{
              color: theme.color.text3,
              fontFamily: theme.fontFamily.regular,
              fontSize: theme.fontSize.caption,
              textAlign: rtl ? 'right' : 'left',
              writingDirection: rtl ? 'rtl' : 'ltr',
            }}
          >
            {line}
          </Text>
        ))}
      </View>

      <EstimateSetupNotice
        language={language}
        message={estimate.setupNotice}
        testID="insights-whole-site-estimate-setup-required"
      />
    </View>
  );
}

function PeopleCountsSection({
  state,
  language,
}: {
  state: ResourceState<MobileOperatorSiteFactSnapshot> & { refreshing?: boolean };
  language: InsightsLanguage;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const copy = insightsPeopleCopy(language, tx);
  const rtl = language === 'ar';

  let message: string | null = null;
  if (state.status === 'loading') message = copy.loading;
  else if (state.status === 'denied') message = copy.denied;
  else if (state.status === 'unavailable') message = copy.unavailableHere;
  else if (state.status === 'reauthenticate' || state.status === 'terms')
    message = copy.signInAgain;
  else if (state.status === 'offline') message = copy.offline;
  else if (!state.data) message = copy.loadFailed;

  return (
    <View style={{ gap: theme.spacing.sm }} testID="insights-people-counts">
      <Text
        style={{
          color: theme.color.text,
          fontFamily: theme.fontFamily.bold,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          textAlign: rtl ? 'right' : 'left',
          writingDirection: rtl ? 'rtl' : 'ltr',
        }}
      >
        {copy.peopleCounts}
      </Text>

      {message ? <PeopleCountsMessage language={language} message={message} /> : null}

      {state.data
        ? (() => {
            const projection = projectOperatorFacts(state.data, language, tx);
            const noFacts = projection.areas.length === 0 && projection.boundaries.length === 0;
            return (
              <>
                {state.status === 'stale' || state.stale === true ? (
                  <Text
                    style={{
                      color: theme.color.warning,
                      fontFamily: theme.fontFamily.medium,
                      fontSize: theme.fontSize.caption,
                      textAlign: rtl ? 'right' : 'left',
                      writingDirection: rtl ? 'rtl' : 'ltr',
                    }}
                  >
                    {copy.staleData}
                  </Text>
                ) : null}

                {noFacts ? (
                  <PeopleCountsMessage language={language} message={copy.noFacts} />
                ) : null}

                {projection.areas.map((area) => {
                  const selectorId = stableSelectorId(area.id);
                  return (
                    <View
                      key={area.id}
                      style={cardStyle(theme)}
                      testID={`insights-area-${selectorId}`}
                    >
                      <View
                        style={{
                          alignItems: 'center',
                          flexDirection: 'row',
                          gap: theme.spacing.sm,
                          justifyContent: 'space-between',
                        }}
                      >
                        <Text
                          numberOfLines={2}
                          style={{
                            color: theme.color.text,
                            flex: 1,
                            fontFamily: theme.fontFamily.bold,
                            fontSize: theme.fontSize.section,
                            fontWeight: theme.fontWeight.bold,
                            textAlign: rtl ? 'right' : 'left',
                            writingDirection: rtl ? 'rtl' : 'ltr',
                          }}
                        >
                          {area.label}
                        </Text>
                        <View testID={`insights-area-quality-${selectorId}`}>
                          <StatusPill
                            icon={area.quality.tone === 'healthy' ? 'check-circle' : 'info'}
                            label={area.quality.label}
                            tone={area.quality.tone}
                          />
                        </View>
                      </View>
                      <Text
                        accessibilityLabel={`${area.metricLabel}: ${area.value}`}
                        style={{
                          color: area.available ? theme.color.text : theme.color.text3,
                          fontFamily: theme.fontFamily.heavy,
                          fontSize: theme.fontSize.display,
                          fontVariant: ['tabular-nums'],
                          fontWeight: theme.fontWeight.heavy,
                          lineHeight: theme.lineHeight.display,
                          textAlign: rtl ? 'right' : 'left',
                          writingDirection: rtl ? 'rtl' : 'ltr',
                        }}
                        testID={`insights-area-value-${selectorId}`}
                      >
                        {area.value}
                      </Text>
                      {[area.metricLabel, area.methodLabel, area.observedLabel, area.limitation]
                        .filter((line): line is string => Boolean(line))
                        .map((line, index) => (
                          <Text
                            key={`${line}-${index}`}
                            style={{
                              color: index === 0 ? theme.color.text2 : theme.color.text3,
                              fontFamily:
                                index === 0 ? theme.fontFamily.medium : theme.fontFamily.regular,
                              fontSize: index === 0 ? theme.fontSize.label : theme.fontSize.caption,
                              textAlign: rtl ? 'right' : 'left',
                              writingDirection: rtl ? 'rtl' : 'ltr',
                            }}
                            testID={
                              index === 2 ? `insights-area-observed-${selectorId}` : undefined
                            }
                          >
                            {line}
                          </Text>
                        ))}
                    </View>
                  );
                })}

                {projection.missingSiteEstimate ? (
                  <MissingSiteEstimateCard
                    estimate={projection.missingSiteEstimate}
                    language={language}
                  />
                ) : null}

                {projection.boundaries.map((boundary) => {
                  const selectorId = stableSelectorId(boundary.id);
                  return (
                    <View
                      key={boundary.id}
                      style={cardStyle(theme)}
                      testID={`insights-boundary-${selectorId}`}
                    >
                      <View
                        style={{
                          alignItems: 'center',
                          flexDirection: 'row',
                          gap: theme.spacing.sm,
                          justifyContent: 'space-between',
                        }}
                      >
                        <Text
                          style={{
                            color: theme.color.text,
                            flex: 1,
                            fontFamily: theme.fontFamily.bold,
                            fontSize: theme.fontSize.section,
                            fontWeight: theme.fontWeight.bold,
                            textAlign: rtl ? 'right' : 'left',
                            writingDirection: rtl ? 'rtl' : 'ltr',
                          }}
                        >
                          {boundary.label}
                        </Text>
                        <StatusPill
                          icon={boundary.quality.tone === 'healthy' ? 'check-circle' : 'info'}
                          label={boundary.quality.label}
                          tone={boundary.quality.tone}
                        />
                      </View>

                      <EstimateSetupNotice
                        language={language}
                        message={boundary.estimate.setupNotice}
                        testID={`insights-mall-estimate-setup-required-${selectorId}`}
                      />

                      <View
                        style={{
                          backgroundColor: theme.color.surface2,
                          borderRadius: theme.radius.md,
                          gap: theme.spacing.xxs,
                          padding: theme.spacing.sm,
                        }}
                        testID={`insights-mall-estimate-${selectorId}`}
                      >
                        <Text
                          style={{
                            color: theme.color.text2,
                            fontFamily: theme.fontFamily.medium,
                            fontSize: theme.fontSize.label,
                            textAlign: rtl ? 'right' : 'left',
                            writingDirection: rtl ? 'rtl' : 'ltr',
                          }}
                        >
                          {boundary.estimate.metricLabel}
                        </Text>
                        <Text
                          accessibilityLabel={`${boundary.estimate.metricLabel}: ${boundary.estimate.value}`}
                          style={{
                            color: boundary.estimate.available
                              ? theme.color.text
                              : theme.color.text3,
                            fontFamily: theme.fontFamily.heavy,
                            fontSize: theme.fontSize.display,
                            fontVariant: ['tabular-nums'],
                            fontWeight: theme.fontWeight.heavy,
                            lineHeight: theme.lineHeight.display,
                            textAlign: rtl ? 'right' : 'left',
                            writingDirection: rtl ? 'rtl' : 'ltr',
                          }}
                        >
                          {boundary.estimate.value}
                        </Text>
                        {[
                          boundary.estimate.methodLabel,
                          boundary.estimate.observedLabel,
                          boundary.estimate.limitation,
                        ]
                          .filter((line): line is string => Boolean(line))
                          .map((line) => (
                            <Text
                              key={line}
                              style={{
                                color: theme.color.text3,
                                fontFamily: theme.fontFamily.regular,
                                fontSize: theme.fontSize.caption,
                                textAlign: rtl ? 'right' : 'left',
                                writingDirection: rtl ? 'rtl' : 'ltr',
                              }}
                            >
                              {line}
                            </Text>
                          ))}
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          flexWrap: 'wrap',
                          gap: theme.spacing.sm,
                        }}
                      >
                        <View
                          style={{
                            backgroundColor: theme.color.surface2,
                            borderRadius: theme.radius.md,
                            flexBasis: 220,
                            flexGrow: 1,
                            gap: theme.spacing.xs,
                            padding: theme.spacing.sm,
                          }}
                          testID={`insights-latest-movement-${selectorId}`}
                        >
                          <Text
                            style={{
                              color: theme.color.text2,
                              fontFamily: theme.fontFamily.semibold,
                              fontSize: theme.fontSize.label,
                              fontWeight: theme.fontWeight.semibold,
                              textAlign: rtl ? 'right' : 'left',
                              writingDirection: rtl ? 'rtl' : 'ltr',
                            }}
                          >
                            {copy.latestMovement}
                          </Text>
                          <CrossingPair
                            entries={boundary.latestEntries}
                            exits={boundary.latestExits}
                            language={language}
                          />
                        </View>
                        <View
                          style={{
                            backgroundColor: theme.color.surface2,
                            borderRadius: theme.radius.md,
                            flexBasis: 220,
                            flexGrow: 1,
                            gap: theme.spacing.xs,
                            padding: theme.spacing.sm,
                          }}
                          testID={`insights-reporting-day-${selectorId}`}
                        >
                          <Text
                            style={{
                              color: theme.color.text2,
                              fontFamily: theme.fontFamily.semibold,
                              fontSize: theme.fontSize.label,
                              fontWeight: theme.fontWeight.semibold,
                              textAlign: rtl ? 'right' : 'left',
                              writingDirection: rtl ? 'rtl' : 'ltr',
                            }}
                          >
                            {copy.reportingDay}
                          </Text>
                          <CrossingPair
                            entries={boundary.dayEntries}
                            exits={boundary.dayExits}
                            language={language}
                          />
                        </View>
                      </View>
                    </View>
                  );
                })}

                <Text
                  style={{
                    color: theme.color.text3,
                    fontFamily: theme.fontFamily.regular,
                    fontSize: theme.fontSize.caption,
                    textAlign: rtl ? 'right' : 'left',
                    writingDirection: rtl ? 'rtl' : 'ltr',
                  }}
                  testID="insights-reporting-time"
                >
                  {projection.reportingTime}
                </Text>
              </>
            );
          })()
        : null}
    </View>
  );
}

// The design's dot + "Updated 4 min ago · Complete". Both halves already existed
// in analyticsProjection and were never called by anything.
function FreshnessLine({ response }: { response: MobileAnalyticsResponse }) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const completeness = projectCompleteness(response, tx);
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.xxs }}>
      <View
        style={{
          backgroundColor: completeness.complete ? theme.color.healthy : theme.color.warning,
          borderRadius: theme.radius.pill,
          height: 6,
          width: 6,
        }}
      />
      <Text
        style={{
          color: theme.color.text3,
          fontFamily: theme.fontFamily.regular,
          fontSize: theme.fontSize.caption,
        }}
      >
        {`${updatedLabel(response.generatedAt, new Date(), tx)} · ${completeness.label}`}
      </Text>
    </View>
  );
}

function partialOf(section: MobileAnalyticsSection | undefined): boolean {
  return section?.status === 'partial';
}

// One card's worth of "this part didn't come through" - the same card frame
// as every other card, so it reads as a fifth citizen of the list rather than
// an error banner, but with no figures to draw. Never the section's own
// reason string or key: that is a diagnostic value, not owner language.
function UnavailableCard({ title }: { title: string }) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  return (
    <View style={cardStyle(theme)}>
      <Text
        style={{
          color: theme.color.text,
          fontFamily: theme.fontFamily.bold,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          color: theme.color.text3,
          fontFamily: theme.fontFamily.regular,
          fontSize: theme.fontSize.caption,
        }}
      >
        {tx('sectionUnavailable')}
      </Text>
    </View>
  );
}

// The ring is the biggest coloured shape on the card, so it is the first
// thing read - it must agree with the digits inside it, never contradict
// them. Green at any availability below 100% tells the owner "all fine" while
// the offline count says otherwise; this is the difference the ring must
// carry instead.
function cameraRingColor(
  theme: Theme,
  cameras: {
    percentage: number | null;
    offline: number;
    notWorking: number;
    statusNotReported: number;
  },
): string {
  if (cameras.percentage === null) return theme.color.warning;
  if (cameras.percentage < 60) return theme.color.danger;
  // A camera nobody reported on is a camera the owner cannot be told is fine,
  // so the ring never reads all-clear while one of them is outstanding.
  if (cameras.offline > 0 || cameras.notWorking > 0 || cameras.statusNotReported > 0)
    return theme.color.warning;
  return theme.color.healthy;
}

function InsightsCards({
  data,
  language,
  siteNames,
  onReviewAlerts,
  onViewPlates,
}: {
  data: MobileAnalyticsResponse;
  language: InsightsLanguage;
  siteNames: ReadonlyMap<string, string>;
  onReviewAlerts?: () => void;
  onViewPlates?: () => void;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const number = (value: number) => new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-arab' : 'en').format(value);
  const sections = data.sections;

  const overview = projectOverview(sections.overview, tx, language);
  const overviewTrend = projectSampledMovementTrend(sections.overview, tx, language);
  const alerts = projectAlertAnalytics(sections.alerts, tx, language);
  const alertTrend = projectTrend(sections.alerts, tx, language);
  const cameras = projectCameraAvailability(sections.cameras);
  const cameraSites = projectCameraSites(sections.cameras, siteNames, tx);
  const vehicles = projectVehicleActivity(sections.lpr, tx, language);
  // The window the server actually answered for, not the one the control has
  // selected - if a request is still in flight the two disagree, and the figures
  // on screen belong to the answered one.
  const answered = windowLabel(data.scope.window, tx);


  // A section that failed to load still has something to show - its own
  // "could not load" card - so it must not be counted as "nothing at all".
  // Only sections that are silently, expectedly absent (disabled, forbidden)
  // fall through to the whole-screen empty state below.
  const anyCouldNotLoad =
    sectionCouldNotLoad(sections.overview) ||
    sectionCouldNotLoad(sections.alerts) ||
    sectionCouldNotLoad(sections.cameras) ||
    sectionCouldNotLoad(sections.lpr);
  const nothing =
    !overview && overviewTrend.length === 0 && !alerts && !cameras && !vehicles && !anyCouldNotLoad;
  if (nothing) {
    const reason = analyticsEmptyReason(data, tx);
    return <EmptyState body={reason.body} icon="check-circle" title={reason.title} />;
  }

  // Every big figure on this screen is set in Inter (fontFamily.heavy/bold).
  // These two supporting styles had no fontFamily at all, so the caption
  // under a number fell back to the phone's system font - Roboto next to
  // Inter reads as two apps stitched together, and the mismatched line is the
  // one carrying the meaning.
  const caption = {
    color: theme.color.text2,
    fontFamily: theme.fontFamily.medium,
    fontSize: theme.fontSize.label,
  } as const;
  const note = {
    color: theme.color.text3,
    fontFamily: theme.fontFamily.regular,
    fontSize: theme.fontSize.caption,
  } as const;

  return (
    <View style={{ gap: theme.spacing.md }}>
      {overview || overviewTrend.length > 0 ? (
        <Card partial={partialOf(sections.overview)} title={tx('sampled.title')}>
          <Text style={note} testID="insights-sampled-history-warning">
            {tx('sampled.note')}
          </Text>
          <Text style={note}>{tx('window.last', { window: answered })}</Text>
          {overview ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
              {overview.map((metric) => (
                <Figure key={metric.key} metric={metric} />
              ))}
            </View>
          ) : null}
          {overviewTrend.length > 0 ? (
            <TrendBars color={theme.color.primary} points={overviewTrend} />
          ) : null}
          {/* The design's whole point of this card: it hands the owner
              straight to the thing that changed instead of leaving them to
              close the overlay and find the tab themselves. */}
          {onReviewAlerts || onViewPlates ? (
            <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
              {onReviewAlerts ? (
                <View style={{ flex: 1 }}>
                  <PrimaryButton label={tx('reviewAlerts')} onPress={onReviewAlerts} />
                </View>
              ) : null}
              {onViewPlates ? (
                <View style={{ flex: 1 }}>
                  <SecondaryButton label={tx('viewPlates')} onPress={onViewPlates} />
                </View>
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : sectionCouldNotLoad(sections.overview) ? (
        <UnavailableCard title={tx(SECTION_TITLE.overview)} />
      ) : null}

      {alerts ? (
        <Card partial={partialOf(sections.alerts)} title={tx(SECTION_TITLE.alerts)}>
          {/* Both figures below are window-scoped: `total` counts the alerts in
              the answered window, and "still open" counts the unfinished ones
              among those - not the account's whole backlog. Without this line the
              total reads as a lifetime sum, which is the exact defect the design
              brief names. */}
          <Text style={note}>{tx('window.covering', { window: answered })}</Text>
          <View style={{ flexDirection: 'row', gap: theme.spacing.lg }}>
            {alerts.total ? (
              <Figure
                metric={{ key: 'total', label: tx('total'), value: alerts.total, emphasis: false }}
              />
            ) : null}
            {alerts.activeNow === null ? null : (
              <View style={{ minWidth: 92 }}>
                <Text
                  accessibilityLabel={tx('analytics.openA11y', { value: number(alerts.activeNow) })}
                  style={{
                    color: theme.color.danger,
                    fontFamily: theme.fontFamily.heavy,
                    fontSize: theme.fontSize.display,
                    fontVariant: ['tabular-nums'],
                    fontWeight: theme.fontWeight.heavy,
                    lineHeight: theme.lineHeight.display,
                  }}
                >
                  {number(alerts.activeNow)}
                </Text>
                <Text style={caption}>{tx('stillOpen')}</Text>
              </View>
            )}
          </View>
          {alertTrend.length > 0 ? (
            <TrendBars color={theme.color.danger} points={alertTrend} />
          ) : null}
          {alerts.groups.length > 0 ? <ShareGroups groups={alerts.groups} /> : null}
          {onReviewAlerts ? (
            <SecondaryButton label={tx('filteredAlerts')} onPress={onReviewAlerts} />
          ) : null}
        </Card>
      ) : sectionCouldNotLoad(sections.alerts) ? (
        <UnavailableCard title={tx(SECTION_TITLE.alerts)} />
      ) : null}

      {cameras ? (
        <Card partial={partialOf(sections.cameras)} title={tx(SECTION_TITLE.cameras)}>
          {cameras.capped ? (
            // Every figure below the ring - the percentage, the offline count, the
            // fault count, the per-site breakdown - is counted from this same
            // page of cameras. Above 100 that page is known to be incomplete, so
            // showing any of them would be a guess dressed up as a fact; only
            // the one honest thing survives.
            <Text style={note}>
              {tx('analytics.capped', { total: number(cameras.total) })}
            </Text>
          ) : cameras.percentage === null ? (
            // Not one camera came back with a health state, so there is no share
            // for the ring to draw. Saying "0% available" here would report an
            // outage the wire never claimed.
            <Text style={note}>
              {tx('analytics.noStatus', { total: number(cameras.total) })}
            </Text>
          ) : (
            <>
              <View style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.md }}>
                <View
                  accessible
                  accessibilityLabel={tx('analytics.percentAvailable', { value: number(cameras.percentage) })}
                  style={{
                    alignItems: 'center',
                    aspectRatio: 1,
                    borderColor: cameraRingColor(theme, cameras),
                    borderRadius: theme.radius.pill,
                    borderWidth: 3,
                    justifyContent: 'center',
                    minHeight: 58,
                    minWidth: 58,
                    padding: theme.spacing.xxs,
                  }}
                >
                  <Text
                    adjustsFontSizeToFit
                    numberOfLines={1}
                    style={{
                      color: theme.color.text,
                      fontFamily: theme.fontFamily.heavy,
                      fontSize: theme.fontSize.label,
                      fontWeight: theme.fontWeight.heavy,
                    }}
                  >
                    {new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-arab' : 'en', { style: 'percent' }).format(cameras.percentage / 100)}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: theme.spacing.xxs }}>
                  <Text
                    style={{
                      color: theme.color.text,
                      fontFamily: theme.fontFamily.semibold,
                      fontSize: theme.fontSize.body,
                      fontWeight: theme.fontWeight.semibold,
                    }}
                  >
                    {tx('analytics.availableOf', { available: number(cameras.available), reported: number(cameras.reported) })}
                  </Text>
                  {cameras.offline > 0 ? (
                    <Text
                      style={{
                        color: theme.color.warning,
                        fontFamily: theme.fontFamily.medium,
                        fontSize: theme.fontSize.label,
                      }}
                    >
                      {tx('analytics.offline', { value: number(cameras.offline) })}
                    </Text>
                  ) : null}
                  {cameras.notWorking > 0 ? (
                    // Home calls this same wire status "Camera not working properly"
                    // (SiteOverviewScreen.tsx). "Paused, not down" claimed a
                    // deliberate, harmless choice for what is actually a fault - the
                    // two screens must describe the same camera the same way.
                    <Text style={note}>{tx('analytics.notWorking', { value: number(cameras.notWorking) })}</Text>
                  ) : null}
                  {cameras.statusNotReported > 0 ? (
                    // These are outside every figure above, including the
                    // denominator - so the estate total is named here, or the
                    // owner reads "3 of 3 available" for an estate of five and
                    // Home's own camera count looks like a different account's.
                    <Text
                      style={note}
                    >{tx('analytics.statusNotReported', { value: number(cameras.statusNotReported), total: number(cameras.total) })}</Text>
                  ) : null}
                </View>
              </View>
              {cameraSites.length > 0 ? (
                <View style={{ gap: theme.spacing.xxs }}>
                  <Text
                    style={{
                      color: theme.color.text3,
                      fontFamily: theme.fontFamily.semibold,
                      fontSize: theme.fontSize.caption,
                      fontWeight: theme.fontWeight.semibold,
                    }}
                  >
                    {tx('bySite')}
                  </Text>
                  {cameraSites.map((site, index) => (
                    <View
                      key={`${site.name}-${index}`}
                      style={{ alignItems: 'center', flexDirection: 'row', gap: theme.spacing.xs }}
                    >
                      <Text
                        numberOfLines={1}
                        style={{
                          color: theme.color.text,
                          flex: 1,
                          fontFamily: theme.fontFamily.medium,
                          fontSize: theme.fontSize.label,
                        }}
                      >
                        {site.name}
                      </Text>
                      <Text
                        style={{
                          color: theme.color.text2,
                          fontFamily: theme.fontFamily.medium,
                          fontSize: theme.fontSize.label,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {site.total > 0
                          ? tx('analytics.of', { online: number(site.online), total: number(site.total) })
                          : // Nothing at this site reported. The row still has to
                            // appear - a named site silently missing from the
                            // list is worse than one that says why it has no
                            // figure - so it states the count instead of a share.
                            tx('analytics.notReported', { value: number(site.statusNotReported) })}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          )}
        </Card>
      ) : sectionCouldNotLoad(sections.cameras) ? (
        <UnavailableCard title={tx(SECTION_TITLE.cameras)} />
      ) : null}

      {vehicles ? (
        <Card partial={partialOf(sections.lpr)} title={tx(SECTION_TITLE.lpr)}>
          <Text style={note}>{tx('window.covering', { window: answered })}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
            {vehicles.map((metric) => (
              <Figure key={metric.key} metric={metric} />
            ))}
          </View>
          {onViewPlates ? (
            <SecondaryButton label={tx('plateActivity')} onPress={onViewPlates} />
          ) : null}
        </Card>
      ) : sectionCouldNotLoad(sections.lpr) ? (
        <UnavailableCard title={tx(SECTION_TITLE.lpr)} />
      ) : null}
    </View>
  );
}

export function InsightsHomeScreen({
  siteId,
  scopeLabel,
  siteNames = NO_SITE_NAMES,
  window,
  onSelectWindow,
  state,
  peopleCountsState,
  onRetry,
  onClose,
  onReauthenticate,
  onReviewAlerts,
  onViewPlates,
}: {
  siteId: string | null | undefined;
  // A human site name. The overlay resolves it; an id never reaches this screen.
  scopeLabel?: string | null;
  siteNames?: ReadonlyMap<string, string>;
  window: AnalyticsWindow;
  onSelectWindow: (next: AnalyticsWindow) => void;
  // `refreshing` is optional the same way LnprListScreen.tsx:121 widens it:
  // `useResource` has always returned it (state/useResource.ts:78), but this
  // screen never read it, so pulling down on "Updated 4 min ago" did nothing.
  state: ResourceState<MobileAnalyticsResponse> & { refreshing?: boolean };
  peopleCountsState: ResourceState<MobileOperatorSiteFactSnapshot> & { refreshing?: boolean };
  onRetry: () => void;
  // This screen is an overlay, not a tab (InsightsOverlay.tsx). The design's
  // overlay header carries a back chevron, which is exactly AppShell's onBack.
  onClose?: () => void;
  onReauthenticate?: () => void;
  // Insights answers "is anything wrong?" - these two hand the owner straight
  // to the tab that changed instead of leaving them to close the overlay and
  // find it themselves. InsightsOverlay.tsx supplies both: close the modal,
  // then switch tabs.
  onReviewAlerts?: () => void;
  onViewPlates?: () => void;
}) {
  const { t: tx } = useTranslation('insights');
  const theme = useTheme();
  const { language } = useAppLanguage();
  const scopeNotice = analyticsScopeNotice(siteId, tx);
  const emptyReason = analyticsEmptyReason(state.data, tx);
  // Pulling down on "Updated 4 min ago" used to do nothing - the design draws
  // it right at the top of a scroller, which is the one gesture an owner
  // reaching for a newer figure will try unprompted.
  const refreshControl = useRefreshControl(
    state.refreshing === true || peopleCountsState.refreshing === true,
    onRetry,
  );
  const isStale = state.status === 'stale' || state.stale === true;

  return (
    <AppShell onBack={onClose} title={tx('title')}>
      {/* The window switch and the freshness line used to live inside the
          ScrollView, so an owner who scrolled down to People counts and wanted
          the same numbers over 30 days had to scroll all the way back to the
          top - losing their place - to find the switch, and could not see how
          fresh the numbers were while reading them. The design's own header
          (Veyviz Mobile v2.dc.html:568) is sticky above the scroller for the
          same reason; this is that header, sitting between AppShell's TopBar
          and the scroller instead. */}
      {/* Nothing to pin when there is no site to scope to (analyticsScopeNotice
          below fires and scopeLabel is never set alongside it) - an empty
          bordered strip above the "no sites" message would be its own defect. */}
      {scopeLabel || !scopeNotice || isStale ? (
        <View
          style={{
            borderBottomColor: theme.color.border,
            borderBottomWidth: 1,
            gap: theme.spacing.sm,
            padding: theme.spacing.md,
          }}
        >
          {/* Pinned here rather than left inside ResourceBoundary further
              down (hideStaleNotice below): that copy lived in the scrolling
              body, so it scrolled out of sight the moment the owner read past
              People counts or Number plates, at the exact point the freshness line beside
              it (below) is meant to be trusted. */}
          {isStale ? <StaleNotice state={state} /> : null}
          {scopeLabel ? (
            <Text
              style={{
                color: theme.color.text2,
                fontFamily: theme.fontFamily.medium,
                fontSize: theme.fontSize.label,
              }}
            >
              {scopeLabel}
            </Text>
          ) : null}
          {scopeNotice ? null : (
            <>
              <WindowControl onSelect={onSelectWindow} window={window} />
              {/* "Complete" describes the old payload's own section coverage -
                  true when it was fetched, but printed
                  beside "may be out of date" it reads as a contradictory
                  current-success message. StaleNotice above already says the
                  honest thing, so this line steps aside while it is stale
                  rather than arguing with it. */}
              {state.data && !isStale ? <FreshnessLine response={state.data} /> : null}
            </>
          )}
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={{ gap: theme.spacing.md, padding: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        {scopeNotice ? (
          <EmptyState body={scopeNotice.body} icon="location-searching" title={scopeNotice.title} />
        ) : (
          <>
            <PeopleCountsSection language={language} state={peopleCountsState} />
            <ResourceBoundary
              emptyBody={emptyReason.body}
              emptyTitle={emptyReason.title}
              onReauthenticate={onReauthenticate}
              onRetry={onRetry}
              state={state}
              // Said once already, pinned above the scroller - see the sticky
              // header block just above.
              hideStaleNotice
            >
              {(data) => (
                <>
                  <InsightsCards
                    data={data}
                    language={language}
                    onReviewAlerts={onReviewAlerts}
                    onViewPlates={onViewPlates}
                    siteNames={siteNames}
                  />
                  {/* Inside the success branch on purpose: the design's own
                      copy for these two (markup 674-681, rewritten above to
                      drop the developer language) is a confident claim about
                      a working feature, and it must never sit under a loading
                      skeleton or a "could not load" error - the failure is
                      the thing the owner needs to see first. */}
                  <SectionHeader title={tx('planned')} />
                  {PLANNED_PANELS.map((panel) => (
                    <PlannedPanel body={tx(`${panel}.body`)} key={panel} title={tx(`${panel}.title`)} />
                  ))}
                </>
              )}
            </ResourceBoundary>
          </>
        )}
      </ScrollView>
    </AppShell>
  );
}

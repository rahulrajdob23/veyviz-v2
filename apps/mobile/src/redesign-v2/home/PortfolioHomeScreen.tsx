import { useAppLanguage } from '../i18n';
import { localizedNumber } from '../state/localizedFormatting';
import { useTranslation } from 'react-i18next';
import { sourceUnavailable } from './copy';
// apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx
//
// The design gives Home no title bar (prototype 207-316): the greeting is the title, and
// the order is deliberate: human context, portfolio status, then ranked attention.
// The greeting is the largest type on the screen and the summary sentence
// sits under it in secondary weight, because the human frame outranks the metrics.
import React, { useRef } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import {
  EmptyState,
  MetricCard,
  ResourceBoundary,
  SectionHeader,
  SecondaryButton,
  StaleNotice,
} from '../design-system/components';
import { AttentionCard, HomeHeader, SiteCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import { useServices } from '../state/ServicesContext';
import type { AttentionItem } from './attentionRanking';
import { cameraOnlineMetric, type HomeModel, type SiteSummary } from './homeProjection';

// Keep the portfolio summary visible; the full ranked feed has its own screen.
const ATTENTION_TEASER = 1;

// Past this font setting the three-across metric row no longer fits the phone it is
// drawn on. At 393dp each tile keeps roughly 83dp of label width, and the single word
// "attention" is wider than that once the label grows past about 17dp - one word cannot
// be wrapped, so it is simply cut off, and a three-digit alert count goes with it. Above
// the threshold the tiles go one per row instead. Nothing is dropped and no label is
// shortened to make room: the row just stops being a row, which is the only way all
// three numbers stay readable for the person who turned the font up to read them.
const METRIC_STACK_FONT_SCALE = 1.3;

// "Every number on this screen is a door." A metric that answers "18 cameras online"
// and then refuses to say which two are not is a dead end, so each tile carries the
// question's own follow-up. MetricCard is shared chrome and takes no press handler, so
// the tile is wrapped rather than changed - the wrapper is `accessible`, which groups
// the tile's own text into one screen-reader stop that ends in where the tap leads.
function MetricDoor({
  children,
  label,
  destination,
  value,
  caption,
  stateLabel = 'Unavailable',
  onPress,
  stacked,
  paired = false,
}: {
  children: React.ReactNode;
  label: string;
  destination: string;
  value: number | null;
  // Spoken form of MetricCard's own caption ("of 27", "of 50+"), so the door's one
  // announcement carries the same total a sighted owner reads beside the number.
  caption?: string;
  stateLabel?: string;
  onPress?: () => void;
  // One tile per row rather than three across. `flex: 1` has to come off with it:
  // inside a scrolling column a flex child is given no height of its own to share,
  // and the tile would collapse to nothing.
  stacked: boolean;
  paired?: boolean;
}) {
  const { t } = useTranslation('home');
  const { locale } = useAppLanguage();
  const spokenValue = `${value === null ? stateLabel : localizedNumber(value, locale)}${caption ? ` ${caption}` : ''}`;
  const destinationSeparator = /[.!?]$/.test(spokenValue) ? ' ' : '. ';
  return (
    <Pressable
      accessible={Boolean(onPress)}
      accessibilityRole={onPress ? 'button' : undefined}
      // The wrapper groups the tile, so its spoken state must match the card.
      accessibilityLabel={`${label}: ${spokenValue}${onPress ? `${destinationSeparator}${destination}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: stacked || paired ? undefined : 1,
        flexBasis: paired && !stacked ? '48%' : undefined,
        flexGrow: paired && !stacked ? 1 : undefined,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {children}
    </Pressable>
  );
}

export function PortfolioHomeScreen({
  state,
  greeting,
  hasUnreadNotifications,
  onOpenAlerts,
  onOpenAttention,
  onOpenAttentionCentre,
  onOpenBusiness,
  onOpenCameras,
  onOpenIncidents,
  onOpenNotifications,
  onOpenSite,
  onRetry,
}: {
  state: ResourceState<HomeModel> & { refreshing?: boolean };
  greeting: string;
  hasUnreadNotifications: boolean;
  onOpenAlerts: () => void;
  onOpenAttention: (item: AttentionItem) => void;
  onOpenAttentionCentre: () => void;
  onOpenBusiness: () => void;
  onOpenCameras: () => void;
  onOpenIncidents?: (openOnly: boolean) => void;
  onOpenNotifications: () => void;
  // Home's own scroll ends on the site cards in the design (prototype 296-311); there
  // is no Reports button anywhere on it, and Reports already has a real home in the
  // More tab. Kept in the signature only so HomeNavigator still compiles while it is
  // still passing one; it is read by nothing here.
  onOpenReports?: () => void;
  onOpenSite: (site: SiteSummary) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation('home');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const scroll = useRef<ScrollView>(null);
  const resourceTop = useRef(0);
  const sectionsTop = useRef(0);
  const sitesTop = useRef(0);
  const refreshControl = useRefreshControl(state.refreshing, onRetry);
  const { fontScale } = useWindowDimensions();
  const stackMetrics = fontScale >= METRIC_STACK_FONT_SCALE;
  // The design closes the scroll with "Sites in Mehta Group" (prototype 296) so a long
  // page re-confirms whose sites these are at the bottom. `displayLabel` is a human
  // name from tenant discovery; when there is none the header stays generic rather than
  // printing a tenant slug, because "Sites in kgf-studio" breaks the whole page's voice.
  const { workspaces, activeWorkspaceId } = useServices();
  const businessName =
    workspaces?.find((workspace) => workspace.tenantId === activeWorkspaceId)?.displayLabel ?? null;
  const isStale = state.status === 'stale' || state.stale === true;

  return (
    <View style={{ flex: 1, backgroundColor: theme.color.bg }}>
      <HomeHeader
        hasUnreadNotifications={hasUnreadNotifications}
        onOpenBusiness={onOpenBusiness}
        onOpenNotifications={onOpenNotifications}
      />
      {/* Pinned between the header and the scroller, not inside
          ResourceBoundary further down: that copy used to scroll away with
          the rest of the page the moment the owner read past the metrics,
          leaving the site cards below looking as current as if nothing had
          gone wrong. */}
      {isStale ? (
        <View style={{ paddingHorizontal: theme.spacing.md, paddingTop: theme.spacing.xs }}>
          <StaleNotice state={state} />
        </View>
      ) : null}
      <ScrollView
        ref={scroll}
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        refreshControl={refreshControl}
      >
        <View>
          {/* accessibilityRole="header" replaces the title bar this screen no longer
              has, so a screen reader still lands on a heading. */}
          <Text
            accessibilityRole="header"
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.title,
              lineHeight: theme.lineHeight.title,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
            }}
          >
            {greeting}
          </Text>
          {/* One sentence answering "do I need to do anything?" - see
              summariseAttention for why reassurance is conditional. Nothing is
              said at all until there is something true to say.

              The design sets this line in Inter Medium (prototype 231, `font:500 15px
              Inter`). It carried no fontFamily at all, so the second-largest sentence on
              Home rendered in whatever face the phone happened to use for system text -
              beside a greeting that was in Inter, on the one screen the owner reads first. */}
          {state.data ? (
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.body,
                lineHeight: theme.lineHeight.body,
                fontWeight: theme.fontWeight.medium,
                fontFamily: theme.fontFamily.medium,
                marginTop: theme.spacing.xxs,
              }}
            >
              {state.data.summaryForLanguage?.(t, locale) ?? t('informationIncomplete')}
            </Text>
          ) : null}
        </View>

        <View testID="home-resource-section" onLayout={(event) => { resourceTop.current = event.nativeEvent.layout.y; }}>
        <ResourceBoundary
          state={state}
          emptyTitle={t('emptyHeading')}
          emptyBody={t('emptyBody')}
          onRetry={onRetry}
          // Said once already, pinned above the scroller - see the render
          // just under HomeHeader.
          hideStaleNotice
        >
          {(model) => {
            // "of 27" or "of 50+" once, shared by the visible caption and the door's
            // spoken label - see the MetricDoor for "Cameras online" below.
            const cameraMetric = cameraOnlineMetric(model, t, locale);
            const cameraCaption = cameraMetric.caption;
            const knownAttentionSites = model.sites.filter(
              (site) => site.tone === 'danger' || site.tone === 'warning',
            ).length;
            const attentionValue = model.sitesNeedingAttention;
            const attentionStateLabel = model.sitesNeedingAttention === null && knownAttentionSites > 0
              ? t('atLeastSites', { count: knownAttentionSites, number: localizedNumber(knownAttentionSites, locale) })
              : t('unavailable');
            const attentionCaption = model.sitesNeedingAttention === null && knownAttentionSites > 0
              ? t('totalUnavailable')
              : undefined;
            const pairedMetrics = model.incidentsToday !== undefined;
            const unavailable = model.unavailable.filter((source) => source !== 'incident totals today');
            return (
              // Whole sections are separated by this gap; inside each section below, the
              // heading sits hard against the content it names. Every heading used to be
              // exactly as far from the block above it as from its own rows, so nothing
              // told the eye that "Portfolio status" belonged to the tiles under it rather
              // than to the alert cards over it, and the page scrolled as one grey column.
              <View testID="home-summary-sections" onLayout={(event) => { sectionsTop.current = event.nativeEvent.layout.y; }} style={{ gap: theme.spacing.lg }}>
                {/* Naming what is missing is the difference between "nothing is wrong" and
                  "we could not check". Only one of those is true here. */}
                {unavailable.length > 0 ? (
                  <View style={{ gap: theme.spacing.xxs }}>
                    {unavailable.map((source) => (
                      <Text
                        key={source}
                        style={{
                          color: theme.color.warning,
                          fontSize: theme.fontSize.label,
                          lineHeight: theme.lineHeight.label,
                          fontWeight: theme.fontWeight.medium,
                          // Same missing typeface as the summary above: the one line that
                          // admits a number is incomplete was set in the system font.
                          fontFamily: theme.fontFamily.medium,
                        }}
                      >
                        {sourceUnavailable(source, t)}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {model.incidentsToday === null ? (
                  <View style={{ gap: theme.spacing.xs }}>
                    {model.incidentCountState === 'error' && model.incidentCountRetryable ? <SecondaryButton label={t('retry')} onPress={onRetry} /> : null}
                    {onOpenIncidents ? <SecondaryButton label={t('viewIncidents')} onPress={() => onOpenIncidents(false)} /> : null}
                  </View>
                ) : null}

                <View style={{ gap: theme.spacing.xxs }}>
                  {/* Insights is a top-bar button in the design, not a section
                    action - see HomeHeader. */}
                  <SectionHeader title={t('portfolioStatus')} />
                  <View
                    style={{
                      flexDirection: stackMetrics ? 'column' : 'row',
                      flexWrap: pairedMetrics && !stackMetrics ? 'wrap' : 'nowrap',
                      gap: theme.spacing.xs,
                    }}
                  >
                    {/* The caption carries the total. When the camera page came back at the
                      server cap it reads "of 50+", because one page of 50 is a floor and
                      not a count of the tenant's cameras. Computed once and shared with
                      the door's spoken label, so TalkBack hears the same total a sighted
                      owner reads on the card. */}
                    <MetricDoor
                      caption={cameraCaption}
                      destination={t('openLiveCameras')}
                      label={cameraMetric.label}
                      onPress={onOpenCameras}
                      stacked={stackMetrics}
                      paired={pairedMetrics}
                      value={cameraMetric.value}
                    >
                      <MetricCard stateLabel={t('unavailable')}
                        caption={cameraCaption}
                        label={cameraMetric.label}
                        value={cameraMetric.value}
                      />
                    </MetricDoor>
                    {model.incidentsToday !== undefined ? (
                      <>
                        <MetricDoor label={t('incidentsToday')} value={model.incidentsToday} destination={t('openTodayIncidents')} onPress={onOpenIncidents ? () => onOpenIncidents(false) : undefined} stacked={stackMetrics} paired>
                          <MetricCard stateLabel={t('unavailable')} label={t('incidentsToday')} value={model.incidentsToday} />
                        </MetricDoor>
                        <MetricDoor label={t('openIncidentsToday')} value={model.openIncidentsToday ?? null} destination={t('openTodayOpenIncidents')} onPress={onOpenIncidents ? () => onOpenIncidents(true) : undefined} stacked={stackMetrics} paired>
                          <MetricCard stateLabel={t('unavailable')} label={t('openIncidentsToday')} value={model.openIncidentsToday ?? null} />
                        </MetricDoor>
                      </>
                    ) : <MetricDoor
                      destination={t('openAlertsAction')}
                      label={t('openAlerts')}
                      onPress={onOpenAlerts}
                      stacked={stackMetrics}
                      value={model.openAlerts}
                    >
                      <MetricCard stateLabel={t('unavailable')} label={t('openAlerts')} value={model.openAlerts} />
                    </MetricDoor>}
                    {/* null renders as Unavailable: no site's health being known is not the same
                      as zero sites needing attention. The follow-up question is "what is
                      wrong at them", which is the attention list, not the alert list.

                      "Sites need attention" is the design's own wording for this tile
                      (prototype 1182). The build had lengthened it to "Sites needing
                      attention", which is the longest of the three labels and the first
                      to be cut off in the narrowest box on the screen. */}
                    <MetricDoor
                      destination={t('openAttention')}
                      label={t('sitesNeedAttention')}
                      paired={pairedMetrics}
                      onPress={onOpenAttentionCentre}
                      stacked={stackMetrics}
                      stateLabel={attentionStateLabel}
                      value={attentionValue}
                      caption={attentionCaption}
                    >
                      <MetricCard
                        caption={attentionCaption}
                        label={t('sitesNeedAttention')}
                        value={attentionValue}
                        stateLabel={attentionStateLabel}
                      />
                    </MetricDoor>
                  </View>
                  {model.sites.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('viewSites')}
                      onPress={() => scroll.current?.scrollTo({ y: resourceTop.current + sectionsTop.current + sitesTop.current, animated: true })}
                      style={({ pressed }) => ({ minHeight: theme.touch.minimum, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
                    >
                      <Text style={{ color: theme.color.primary, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.semibold }}>{t('viewSites')}</Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={{ gap: theme.spacing.xxs }}>
                  {/* The design's right-hand slot here is a count, not an action
                    (prototype 237-238): it triages the list before the list is read, and
                    it is inert on purpose - there is nowhere better to go than the rows
                    immediately beneath it. */}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <SectionHeader title={model.incidentsToday === undefined ? t('needsYourAttention') : t('alertsCameraIssues')} />
                    {/* Null means the count could not be established from the server's rollup.
                      The badge is then omitted rather than shown as 0 - "0 urgent" beside a
                      list of alerts reads as an all-clear over the opposite. */}
                    {model.incidentsToday === undefined && model.urgentCount !== null && model.urgentCount > 0 ? (
                      <Text
                        style={{
                          color: theme.color.danger,
                          fontSize: theme.fontSize.label,
                          fontWeight: theme.fontWeight.semibold,
                          fontFamily: theme.fontFamily.semibold,
                        }}
                      >
                        {t('urgentCount', { count: model.urgentCount ?? 0, number: localizedNumber(model.urgentCount, locale) })}
                      </Text>
                    ) : null}
                  </View>
                  {model.attention.length === 0 ? (
                    model.unavailable.length === 0 ? (
                      <EmptyState
                        icon="check-circle"
                        title={t('nothingNeedsAttention')}
                        body={t('urgentAppears')}
                      />
                    ) : (
                      <Text
                        style={{
                          color: theme.color.text2,
                          fontSize: theme.fontSize.body,
                          lineHeight: theme.lineHeight.body,
                          fontFamily: theme.fontFamily.regular,
                        }}
                      >
                        {t('attentionIncomplete')}
                      </Text>
                    )
                  ) : (
                    <View style={{ gap: theme.spacing.xs }}>
                      {/* Deliberately no count in this label. The rows in hand are one
                        capped page, so "See all 50" would put the page limit on screen
                        as though it were the portfolio's figure - the exact mistake the
                        summary line above was fixed for. The badge beside the section
                        title already carries the number that is entitled to be there. */}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={model.incidentsToday === undefined ? t('seeAttention') : t('viewAlertsCameraIssues')}
                          onPress={onOpenAttentionCentre}
                          style={({ pressed }) => ({
                            minHeight: theme.touch.minimum,
                            justifyContent: 'center',
                            opacity: pressed ? 0.7 : 1,
                          })}
                        >
                          <Text
                            style={{
                              color: theme.color.primary,
                              fontSize: theme.fontSize.label,
                              fontWeight: theme.fontWeight.semibold,
                              fontFamily: theme.fontFamily.semibold,
                            }}
                          >
                            {model.incidentsToday === undefined ? t('seeAttention') : t('viewAlertsCameraIssues')}
                          </Text>
                        </Pressable>
                      {model.attention.slice(0, ATTENTION_TEASER).map((item) => (
                        <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                      ))}
                    </View>
                  )}
                </View>

                {model.sites.length === 0 && model.unavailable.includes('sites') ? (
                  <Text
                    style={{
                      color: theme.color.text2,
                      fontSize: theme.fontSize.body,
                      lineHeight: theme.lineHeight.body,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {t('sitesUnnamed')}
                  </Text>
                ) : (
                  <View testID="home-sites-section" onLayout={(event) => { sitesTop.current = event.nativeEvent.layout.y; }} style={{ gap: theme.spacing.xxs }}>
                    <SectionHeader
                      title={businessName ? t('sitesIn', { name: businessName }) : t('yourSites')}
                    />
                    <View style={{ gap: theme.spacing.xs }}>
                      {model.sites.map((site) => (
                        <SiteCard key={site.id} onPress={onOpenSite} site={site} />
                      ))}
                    </View>
                  </View>
                )}
              </View>
            );
          }}
        </ResourceBoundary>
        </View>
      </ScrollView>
    </View>
  );
}

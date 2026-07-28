// apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx
//
// F1 Insights home. Copy is verbatim from
// docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md, section
// "F1 Insights / plates", plus the two "Planned" panels the same design pass
// documents for this screen's watchlist and portfolio-comparison panels
// (captured under the neighbouring "F2 Alert insights" heading, whose copy
// literally reads "matches currently surface inside Alerts" and "the phone
// must not compute portfolio truth locally" - the same rule this screen must
// hold to for every section it renders from the server).
//
// Two things this screen deliberately does NOT build, because the analytics
// contract (MobileAnalyticsResponse, see ../../services/veyvizPorts.ts) has no
// field for them:
//   - A per-visit plate search/filter/list (the design's "Search a plate
//     number" / All·Watchlist·Unknown·Known chips / {{v.plate}} rows). That
//     needs a row-level vehicle-visit list, which belongs to the separate F5
//     "LNPR list" screen, not this one's summary contract.
//   - The "LNPR · Mehta Group · {{ currentSite }}" subtitle under the plates
//     panel. MobileAnalyticsResponse's scope carries only tenantId/siteId
//     (opaque ids, never shown to a user per house rules), not a tenant or
//     site display name. Omitted rather than fabricated.
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import {
  AppShell,
  EmptyState,
  ResourceBoundary,
  SectionHeader,
  StatusPill,
} from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { MobileAnalyticsResponse } from '../../services/veyvizPorts';
import {
  analyticsScopeNotice,
  projectAnalytics,
  type AnalyticsSectionName,
  type ProjectedSection,
} from './analyticsProjection';

const SECTION_TITLE: Record<AnalyticsSectionName, string> = {
  overview: 'Overview',
  alerts: 'Alerts trend',
  cameras: 'Camera availability',
  occupancy: 'Occupancy',
  // Verbatim from the design copy (F1 Insights / plates).
  lpr: 'Number plates',
};

// '7d' -> '7 days', matching the design's fixed "7 days" window label. Anything the
// server sends that this table does not recognise is shown as-is rather than guessed at.
const WINDOW_LABEL: Record<string, string> = {
  '7d': '7 days',
  '24h': '24 hours',
  '30d': '30 days',
};

function windowLabel(window: string): string {
  return WINDOW_LABEL[window] ?? window;
}

// Verbatim from the design copy, both panels captured under "F2 Alert insights" as
// "Planned" - this screen's watchlist and portfolio-comparison panels have no other
// wording documented for them anywhere in the design.
const PLANNED_PANELS = [
  {
    title: 'People watchlist analytics',
    body: 'Face-match profiles, confirmed matches, score and event-time decision. Needs a dedicated Watchlist mobile contract before it can be wired — matches currently surface inside Alerts.',
  },
  {
    title: 'Business & region comparison',
    body: 'Site-to-site and portfolio roll-ups need authoritative aggregates from Mobile Experience — the phone must not compute portfolio truth locally.',
  },
];

function SectionPanel({ section }: { section: ProjectedSection }) {
  const theme = useTheme();
  return (
    <View
      style={{
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
        backgroundColor: theme.color.surface,
        borderColor: theme.color.border,
        borderWidth: 1,
        borderRadius: theme.radius.lg,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          {SECTION_TITLE[section.name as AnalyticsSectionName] ?? section.name}
        </Text>
        {section.partial ? <StatusPill tone="warning" icon="info" label="Partial" /> : null}
      </View>
      {section.partial ? (
        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
          Some of this could not be loaded.
        </Text>
      ) : null}
      {section.metrics.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
          {section.metrics.map((metric) => (
            <View key={metric.key} style={{ minWidth: 96 }}>
              <Text
                accessibilityLabel={`${metric.label}: ${metric.value}`}
                style={{
                  color: theme.color.text,
                  fontSize: theme.fontSize.display,
                  lineHeight: theme.lineHeight.display,
                  fontWeight: theme.fontWeight.heavy,
                  fontFamily: theme.fontFamily.heavy,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {metric.value}
              </Text>
              <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
                {metric.label}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {section.points.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }}>
          {section.points.map((point) => (
            <Text
              key={String(point.key)}
              style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}
            >
              {`${point.key}: ${point.total}`}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function PlannedPanel({ title, body }: { title: string; body: string }) {
  const theme = useTheme();
  return (
    <View
      style={{
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
        backgroundColor: theme.color.surface2,
        borderColor: theme.color.border,
        borderWidth: 1,
        borderRadius: theme.radius.lg,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          {title}
        </Text>
        <StatusPill tone="neutral" icon="schedule" label="Planned" />
      </View>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{body}</Text>
    </View>
  );
}

export function InsightsHomeScreen({
  siteId,
  state,
  onRetry,
  onClose,
  onReauthenticate,
}: {
  siteId: string | null | undefined;
  state: ResourceState<MobileAnalyticsResponse>;
  onRetry: () => void;
  // This screen is an overlay, not a tab (InsightsOverlay.tsx). The design's
  // overlay header carries a back chevron, which is exactly AppShell's onBack.
  onClose?: () => void;
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();
  const scopeNotice = analyticsScopeNotice(siteId);

  return (
    <AppShell onBack={onClose} title="Insights">
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        {scopeNotice ? (
          <EmptyState icon="location-searching" title={scopeNotice.title} body={scopeNotice.body} />
        ) : (
          <ResourceBoundary
            state={state}
            emptyTitle="Nothing to show yet"
            emptyBody="Once activity is recorded at this site, insights appear here."
            onRetry={onRetry}
            onReauthenticate={onReauthenticate}
          >
            {(data) => {
              const sections = projectAnalytics(data);
              return (
                <View style={{ gap: theme.spacing.md }}>
                  {sections.length === 0 ? (
                    <EmptyState
                      icon="check-circle"
                      title="Nothing to show yet"
                      body="Once activity is recorded at this site, insights appear here."
                    />
                  ) : (
                    sections.map((section) => (
                      <View key={section.name}>
                        {section.name === 'lpr' && data?.scope?.window ? (
                          <Text
                            style={{
                              color: theme.color.text3,
                              fontSize: theme.fontSize.caption,
                              marginBottom: theme.spacing.xxs,
                            }}
                          >
                            {windowLabel(data.scope.window)}
                          </Text>
                        ) : null}
                        <SectionPanel section={section} />
                      </View>
                    ))
                  )}

                  <SectionHeader title="Planned" />
                  {PLANNED_PANELS.map((panel) => (
                    <PlannedPanel key={panel.title} title={panel.title} body={panel.body} />
                  ))}
                </View>
              );
            }}
          </ResourceBoundary>
        )}
      </ScrollView>
    </AppShell>
  );
}

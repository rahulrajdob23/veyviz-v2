import { useAppLanguage } from '../i18n';
import { useTranslation } from 'react-i18next';
import { sourceUnavailable } from './copy';
// apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx
//
// The whole attention feed, as one list. This is where "See everything needing
// attention" lands, so it is the one screen that may be long - which is exactly
// why it must not build every card before it draws the first one.
import React, { useCallback } from 'react';
import { FlatList, Pressable, Text, View, type ListRenderItemInfo } from 'react-native';

import { AppShell, EmptyState, ResourceBoundary } from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import { useRefreshControl } from '../state/useRefreshControl';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel } from './homeProjection';

// An attention card is roughly 120dp tall, so eight of them cover the first
// screenful plus the start of the flick past it. The rest are built while the
// owner is reading the ones already there, instead of all of them being built
// before the screen appears at all.
const FIRST_SCREENFUL = 8;

// Module-level so it is the same function on every render - a fresh identity here
// makes FlatList treat every row as new.
const keyExtractor = (item: AttentionItem) => item.id;

export function AttentionCentreScreen({
  state,
  onOpenAlerts,
  onOpenAttention,
  onBack,
  onRetry,
}: {
  // `refreshing` rides alongside the resource state, exactly as it does on Portfolio
  // Home (PortfolioHomeScreen.tsx:91). It means "a reload is in flight", which has to
  // spin the pull gesture without blanking the list the owner is already reading.
  state: ResourceState<HomeModel> & { refreshing?: boolean };
  // Optional: nothing mounts this screen with a route into the Alerts tab yet. Without
  // one the "there are more than these" line below still says so, and points at the
  // Alerts tab in words rather than pretending to be a link that goes nowhere.
  onOpenAlerts?: () => void;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation('home');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  // Pulling down is the one gesture an owner tries without being taught, and on this
  // screen it did nothing at all - which reads as the app having frozen.
  const refreshControl = useRefreshControl(state.refreshing, onRetry);

  // Rebuilt only when the press handler changes. Written inline in the JSX it was a
  // new function on every render, and FlatList re-renders every mounted row when the
  // renderer's identity changes rather than only the rows whose data moved.
  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<AttentionItem>) => (
      <AttentionCard item={item} onPress={onOpenAttention} />
    ),
    [onOpenAttention],
  );

  return (
    <AppShell title={t('needsYourAttention')} onBack={onBack}>
      <ResourceBoundary
        state={state}
        emptyTitle={t('normal')}
        emptyBody={t('nothingNeedsAttention')}
        onRetry={onRetry}
        // ResourceBoundary's ready-state box is only as tall as its content unless it
        // is told otherwise, and a FlatList inside a box like that believes it already
        // fits every row: it never scrolls and it mounts all of them up front. AppShell
        // hands this screen a full-height slot, so the box is told to take it.
        style={{ flex: 1, paddingHorizontal: theme.spacing.md }}
      >
        {(model) => {
          // Every card that came from an alert. The others are camera faults, which the
          // alerts rollup below knows nothing about and must not be counted against.
          const listedAlerts = model.attention.filter(
            (item) => item.kind !== 'camera-fault',
          ).length;
          // The server's own count of everything still open. When it is larger than the
          // number of alert cards below, this screen is showing a prefix - and the link
          // that opened it promised everything. Saying nothing let the owner scroll to
          // the bottom and conclude they had seen the lot.
          //
          // Only said when there is at least one card: with an empty list the screen is
          // already claiming "everything looks normal", and a line underneath naming a
          // pile of open alerts would contradict it on the same screen.
          const activeTotal = model.activeIncidentTotal === undefined ? model.openAlerts : model.activeIncidentTotal;
          const withheldAlerts =
            activeTotal !== null &&
            activeTotal > listedAlerts &&
            model.attention.length > 0;
          const withheldCopy = t(model.activeIncidentTotal === undefined ? 'remainingAlerts' : 'remainingIncidents', { shown: new Intl.NumberFormat(locale).format(listedAlerts), total: new Intl.NumberFormat(locale).format(activeTotal ?? 0) });
          const withheldStyle = {
            color: theme.color.text2,
            fontSize: theme.fontSize.label,
            lineHeight: theme.lineHeight.label,
            fontFamily: theme.fontFamily.regular,
          };

          return (
            <FlatList
              contentContainerStyle={{
                paddingVertical: theme.spacing.md,
                gap: theme.spacing.xs,
              }}
              data={model.attention}
              initialNumToRender={FIRST_SCREENFUL}
              keyExtractor={keyExtractor}
              ListEmptyComponent={
                // Same rule as Portfolio Home: an all-clear is a claim about
                // everything, so it is only made when everything answered. The
                // warnings in the header say what did not.
                model.unavailable.length === 0 ? (
                  <EmptyState
                    icon="check-circle"
                    title={t('normal')}
                    body={t('nothingNeedsAttention')}
                  />
                ) : null
              }
              ListFooterComponent={
                withheldAlerts ? (
                  onOpenAlerts ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={onOpenAlerts}
                      style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
                    >
                      <Text style={withheldStyle}>{withheldCopy}</Text>
                    </Pressable>
                  ) : (
                    <Text style={withheldStyle}>{withheldCopy}</Text>
                  )
                ) : null
              }
              ListHeaderComponent={
                model.unavailable.length > 0 ? (
                  <View style={{ gap: theme.spacing.xxs }}>
                    {model.unavailable.map((source) => (
                      <Text
                        key={source}
                        style={{
                          color: theme.color.warning,
                          fontSize: theme.fontSize.label,
                          lineHeight: theme.lineHeight.label,
                          fontFamily: theme.fontFamily.regular,
                        }}
                      >
                        {sourceUnavailable(source, t)}
                      </Text>
                    ))}
                  </View>
                ) : null
              }
              refreshControl={refreshControl}
              renderItem={renderItem}
              style={{ flex: 1 }}
            />
          );
        }}
      </ResourceBoundary>
    </AppShell>
  );
}

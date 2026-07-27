// apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import { AppShell, EmptyState, ResourceBoundary } from '../design-system/components';
import { AttentionCard } from './components';
import { useTheme } from '../design-system/theme';
import type { ResourceState } from '../state/resourceState';
import type { AttentionItem } from './attentionRanking';
import type { HomeModel } from './homeProjection';

export function AttentionCentreScreen({
  state,
  onOpenAttention,
  onBack,
  onRetry,
}: {
  state: ResourceState<HomeModel>;
  onOpenAttention: (item: AttentionItem) => void;
  onBack: () => void;
  onRetry: () => void;
}) {
  const theme = useTheme();
  return (
    <AppShell title="Needs your attention" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>
        <ResourceBoundary
          state={state}
          emptyTitle="Everything looks normal."
          emptyBody="Nothing needs your attention right now."
          onRetry={onRetry}
        >
          {(model) => (
            <View style={{ gap: theme.spacing.xs }}>
              {/* Same rule as Portfolio Home: an all-clear is a claim about everything,
                  so it is only made when everything answered. */}
              {model.unavailable.map((source) => (
                <Text
                  key={source}
                  style={{ color: theme.color.warning, fontSize: theme.fontSize.label }}
                >
                  {`${source[0].toUpperCase()}${source.slice(1)} could not be loaded.`}
                </Text>
              ))}
              {model.attention.length === 0 && model.unavailable.length === 0 ? (
                <EmptyState
                  icon="check-circle"
                  title="Everything looks normal."
                  body="Nothing needs your attention right now."
                />
              ) : (
                model.attention.map((item) => (
                  <AttentionCard item={item} key={item.id} onPress={onOpenAttention} />
                ))
              )}
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}

import { useState } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { FlatList, StyleSheet, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useSelectedScope } from '../src/providers/ScopeProvider';
import {
  ActionButton,
  ContentScreen,
  LoadingScreen,
  ScreenCard,
  SelectionCard,
  StateScreen,
  StatusDot,
  TextField,
  VeyvizText,
  colors,
  spacing,
} from '../src/ui';

/** Above this many sites, scrolling stops being the fastest way to find one. */
const SEARCH_THRESHOLD = 8;

export default function SiteScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  const [query, setQuery] = useState('');
  if (session.status !== 'authenticated') return <Redirect href="/login" />;
  if (scope.status === 'loading') {
    return (
      <LoadingScreen
        message="Loading the sites authorized for this account."
        title="Loading sites"
      />
    );
  }
  if (scope.status === 'error') {
    return (
      <StateScreen
        code="SITE_SCOPE_UNAVAILABLE"
        contextRows={[
          ['Account', 'Authenticated'],
          ['Site access', 'Could not be confirmed'],
        ]}
        contextTitle="Scope status"
        icon="cloud-off"
        message={scope.error}
        primaryAction={
          <ActionButton icon="refresh" label="Retry" onPress={() => void scope.refresh()} />
        }
        title="Sites unavailable"
      />
    );
  }
  if (scope.status === 'empty') {
    return (
      <StateScreen
        code="SITE_SCOPE_EMPTY"
        contextRows={[
          ['Account', 'Authenticated'],
          ['Authorized sites', 'None returned'],
        ]}
        contextTitle="Scope status"
        icon="location-off"
        message="No sites are available for this account. Contact your Veyviz administrator if you need access."
        primaryAction={
          <ActionButton icon="refresh" label="Check again" onPress={() => void scope.refresh()} />
        }
        title="No authorized sites"
        tone="warning"
      />
    );
  }

  const searchable = scope.sites.length > SEARCH_THRESHOLD;
  const needle = query.trim().toLowerCase();
  const visibleSites =
    searchable && needle
      ? scope.sites.filter((site) => (site.name ?? '').toLowerCase().includes(needle))
      : scope.sites;

  return (
    <ContentScreen>
      <View style={styles.container}>
        <View style={styles.header}>
          <VeyvizText variant="label" tone="accent" style={styles.eyebrow}>
            AUTHORIZED SCOPE
          </VeyvizText>
          <VeyvizText variant="headline">Select a site</VeyvizText>
          <VeyvizText variant="bodyLarge" tone="secondary">
            Only sites returned for your signed-in account are shown.
          </VeyvizText>
        </View>
        {searchable ? (
          <TextField
            accessibilityLabel="Search sites"
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            icon="search"
            label="Search sites"
            onChangeText={setQuery}
            placeholder="Site name"
            returnKeyType="search"
            value={query}
          />
        ) : null}
        <ScreenCard style={styles.listCard}>
          <FlatList
            contentContainerStyle={styles.list}
            data={visibleSites}
            keyExtractor={(site) => site.id}
            ListEmptyComponent={
              <View style={styles.noMatches}>
                <MaterialIcons color={colors.textSecondary} name="search-off" size={22} />
                <VeyvizText tone="secondary" style={styles.noMatchesCopy}>
                  No site name matches this search.
                </VeyvizText>
              </View>
            }
            renderItem={({ item }) => (
              <SelectionCard
                icon="apartment"
                onPress={() => {
                  void scope.selectSite(item.id).then((selected) => {
                    if (selected) router.replace('/(tabs)/dashboard');
                  });
                }}
                selected={scope.siteId === item.id}
                subtitle={scope.siteId === item.id ? 'Current site' : 'Open this site'}
                title={item.name?.trim() || 'Unnamed site'}
              />
            )}
            showsVerticalScrollIndicator={false}
          />
        </ScreenCard>
        <View accessibilityLabel="Tenant safe site selection" style={styles.scopeNote}>
          <StatusDot tone="success" />
          <VeyvizText variant="label" tone="secondary" style={styles.scopeCopy}>
            SITE ACCESS IS LIMITED TO THE ACTIVE ACCOUNT
          </VeyvizText>
        </View>
      </View>
    </ContentScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'center',
    flex: 1,
    gap: spacing.md,
    maxWidth: 760,
    padding: spacing.md,
    width: '100%',
  },
  header: { gap: spacing.xs, paddingVertical: spacing.sm },
  eyebrow: { letterSpacing: 1 },
  listCard: { flex: 1, minHeight: 0, padding: spacing.sm },
  list: { gap: spacing.sm, paddingBottom: spacing.sm },
  scopeNote: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
  },
  scopeCopy: { flexShrink: 1, textAlign: 'center' },
  noMatches: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.lg },
  noMatchesCopy: { textAlign: 'center' },
});

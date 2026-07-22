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
  VeyvizText,
  colors,
  spacing,
} from '../src/ui';

export default function SiteScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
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
        message={scope.error}
        primaryAction={<ActionButton label="Retry" onPress={() => void scope.refresh()} />}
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
        message="No sites are available for this account. Contact your Veyviz administrator if you need access."
        primaryAction={<ActionButton label="Check again" onPress={() => void scope.refresh()} />}
        title="No authorized sites"
        tone="warning"
      />
    );
  }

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
        <ScreenCard style={styles.listCard}>
          <FlatList
            contentContainerStyle={styles.list}
            data={scope.sites}
            keyExtractor={(site) => site.id}
            renderItem={({ item }) => (
              <SelectionCard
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
          <View style={styles.statusDot} />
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
  statusDot: { backgroundColor: colors.success, borderRadius: 999, height: 8, width: 8 },
  scopeCopy: { flexShrink: 1, textAlign: 'center' },
});

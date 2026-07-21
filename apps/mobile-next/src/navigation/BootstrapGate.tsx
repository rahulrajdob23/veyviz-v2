import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Redirect } from 'expo-router';
import { useMobileSession } from '../providers/SessionProvider';
import { useSelectedScope } from '../providers/ScopeProvider';
import { resolveBootstrapRoute } from './bootstrapRoutePolicy';

export function BootstrapGate() {
  const session = useMobileSession();
  const scope = useSelectedScope();
  const decision = resolveBootstrapRoute(session, scope);

  if (decision.kind === 'loading') {
    return (
      <View style={styles.loading} accessibilityLabel="Restoring session">
        <ActivityIndicator size="large" />
      </View>
    );
  }
  return <Redirect href={decision.href} />;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

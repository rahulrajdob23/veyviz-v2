import { ActivityIndicator, Button, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useSelectedScope } from '../src/providers/ScopeProvider';

export default function SiteScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const scope = useSelectedScope();
  if (session.status !== 'authenticated') return <Redirect href="/login" />;
  if (scope.status === 'loading') return <View style={styles.center}><ActivityIndicator size="large" /></View>;
  if (scope.status === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{scope.error}</Text>
        <Button title="Retry" onPress={() => void scope.refresh()} />
      </View>
    );
  }
  if (scope.status === 'empty') {
    return <View style={styles.center}><Text>No sites are available for this account.</Text></View>;
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Select a site</Text>
      <Text style={styles.copy}>Only sites returned for your signed-in account are shown.</Text>
      <FlatList
        data={scope.sites}
        keyExtractor={(site) => site.id}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void scope.selectSite(item.id).then((selected) => {
                if (selected) router.replace('/(tabs)/dashboard');
              });
            }}
            style={[styles.row, scope.siteId === item.id && styles.selected]}
          >
            <Text style={styles.rowTitle}>{item.name?.trim() || 'Unnamed site'}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 12, padding: 24 },
  center: { alignItems: 'center', flex: 1, gap: 16, justifyContent: 'center', padding: 24 },
  title: { fontSize: 24, fontWeight: '700' },
  copy: { color: '#4b5563' },
  error: { color: '#b91c1c', textAlign: 'center' },
  row: { borderColor: '#d1d5db', borderRadius: 8, borderWidth: 1, marginBottom: 10, padding: 16 },
  selected: { borderColor: '#2563eb', borderWidth: 2 },
  rowTitle: { fontSize: 16, fontWeight: '600' },
});

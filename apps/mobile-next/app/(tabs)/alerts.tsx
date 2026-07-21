import { View, Text, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { useEffect, useState } from 'react';
import { createMobileVeyvizApi } from '../../../mobile/src/services/veyvizPorts';

export default function AlertsScreen() {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const api = createMobileVeyvizApi({ baseUrl: process.env.EXPO_PUBLIC_API_URL || 'https://api.veyviz.com' });
        // NOTE: In a real environment we would obtain the valid access token from the PKCE auth runtime.
        // For now, this invokes the real API without fabricating local data.
        const result = await api.getAlerts({ accessToken: '' } as any);
        if (result.ok) {
          setAlerts(result.data);
        } else {
          setError(result.error.message || 'Failed to load alerts');
        }
      } catch (e: any) {
        setError(e.message || 'An unexpected error occurred');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Alerts</Text>
      {loading ? (
        <ActivityIndicator />
      ) : error ? (
        <Text style={{ color: 'red' }}>{error}</Text>
      ) : (
        <FlatList
          data={alerts}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.title}>{item.title}</Text>
              <Text>Severity: {item.severity}</Text>
            </View>
          )}
          ListEmptyComponent={<Text>No alerts found</Text>}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, backgroundColor: '#f5f5f5' },
  header: { fontSize: 24, fontWeight: 'bold', marginBottom: 16 },
  card: { backgroundColor: 'white', padding: 16, marginBottom: 8, borderRadius: 8 },
  title: { fontSize: 18, fontWeight: 'bold' },
});

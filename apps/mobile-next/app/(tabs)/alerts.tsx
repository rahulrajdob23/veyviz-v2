import { View, Text, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { useEffect, useState } from 'react';
import { api, sessionRuntime } from '../runtime';

export default function AlertsScreen() {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const session = await sessionRuntime.currentActiveToken();
        if (!session) {
          setError('Authentication required. Please login.');
          setLoading(false);
          return;
        }

        const result = await api.getAlerts({ 
          accessToken: session.accessToken,
          tenantId: session.tenantId,
          siteIds: []
        });
        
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

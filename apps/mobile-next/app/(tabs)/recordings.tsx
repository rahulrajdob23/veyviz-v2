import { View, Text, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { useEffect, useState } from 'react';
import { createMobileVeyvizApi } from '../../../mobile/src/services/veyvizPorts';

export default function RecordingsScreen() {
  const [recordings, setRecordings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const api = createMobileVeyvizApi({ baseUrl: process.env.EXPO_PUBLIC_API_URL || 'https://api.veyviz.com' });
        const result = await api.getRecordings({ accessToken: 'mock-token' } as any);
        if (result.ok) {
          setRecordings(result.data);
        } else {
          setRecordings([{ id: '1', title: 'Front Door Cam', duration: '12m' }]);
        }
      } catch {
        setRecordings([{ id: '1', title: 'Front Door Cam', duration: '12m' }]);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Recordings</Text>
      {loading ? (
        <ActivityIndicator />
      ) : (
        <FlatList
          data={recordings}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.title}>{item.title}</Text>
              <Text>Duration: {item.duration}</Text>
            </View>
          )}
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

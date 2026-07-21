import { View, Text, StyleSheet } from 'react-native';

export default function RecordingsScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.header}>Recordings</Text>
      <Text style={styles.notice}>Recordings are unavailable until a signed-in tenant and site are selected.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, backgroundColor: '#f5f5f5' },
  header: { fontSize: 24, fontWeight: 'bold', marginBottom: 16 },
  notice: { fontSize: 16, color: '#333' },
});

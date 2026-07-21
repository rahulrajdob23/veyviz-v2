import { View, Text, StyleSheet } from 'react-native';

export default function LnprScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.header}>LNPR Visits</Text>
      <Text style={styles.notice}>LNPR visits are unavailable until a signed-in tenant and site are selected.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, backgroundColor: '#f5f5f5' },
  header: { fontSize: 24, fontWeight: 'bold', marginBottom: 16 },
  notice: { fontSize: 16, color: '#333' },
});

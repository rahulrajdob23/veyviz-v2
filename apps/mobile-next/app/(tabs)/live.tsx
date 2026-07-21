import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

/**
 * The former route rendered an app-to-app component with no typed site inventory.
 * Keep the customer build truthful until Task 6 supplies the owner-backed Live UI.
 */
export default function LiveTab() {
  return (
    <View accessibilityLabel="Live cameras unavailable" style={styles.container}>
      <ActivityIndicator accessibilityLabel="Loading live camera inventory" size="large" />
      <Text style={styles.title}>Live cameras are unavailable</Text>
      <Text style={styles.message}>
        Select a site and retry after the live inventory has loaded.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 24 },
  title: { fontSize: 18, fontWeight: '600', marginTop: 16 },
  message: { marginTop: 8, textAlign: 'center' },
});

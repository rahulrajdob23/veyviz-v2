import { View, StyleSheet, Text } from 'react-native';
// In a real integrated shell, this would pull from the NativeMediaCoordinator context.
// For now, we render a placeholder to show where the shared Live coordinator is mounted,
// without fabricating webrtc URLs or timeouts.

export default function LiveScreen() {
  return (
    <View style={styles.container}>
      <Text>Live Grid Coordinator (Integration Pending)</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#fff',
  }
});

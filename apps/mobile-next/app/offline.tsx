import { Button, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { purgeMobilePrivateState } from '../src/features/session/sessionPurge';

export default function OfflineScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const retry = async () => {
    await session.reload();
    router.replace('/');
  };
  const signOut = async () => {
    await purgeMobilePrivateState();
    await session.signOut();
    router.replace('/tenant');
  };
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Connection required</Text>
      <Text style={styles.copy}>
        Veyviz could not confirm your session or site access. Reconnect and try again.
      </Text>
      <Button title="Retry" onPress={() => void retry()} />
      <Button title="Sign out" onPress={() => void signOut()} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', flex: 1, gap: 16, justifyContent: 'center', padding: 24 },
  title: { fontSize: 24, fontWeight: '700' },
  copy: { color: '#4b5563', textAlign: 'center' },
});

import { Button, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { purgeMobilePrivateState } from '../src/features/session/sessionPurge';

export default function SessionExpiredScreen() {
  const router = useRouter();
  const { error, signOut } = useMobileSession();
  const signInAgain = async () => {
    await purgeMobilePrivateState();
    await signOut();
    router.replace('/tenant');
  };
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sign in again</Text>
      <Text style={styles.copy}>
        {error ?? 'Your session is no longer valid. Private local data will be cleared.'}
      </Text>
      <Button title="Sign in" onPress={() => void signInAgain()} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', flex: 1, gap: 16, justifyContent: 'center', padding: 24 },
  title: { fontSize: 24, fontWeight: '700' },
  copy: { color: '#4b5563', textAlign: 'center' },
});

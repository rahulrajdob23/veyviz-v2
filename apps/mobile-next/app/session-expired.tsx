import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { purgeMobilePrivateState } from '../src/features/session/sessionPurge';
import { ActionButton, StateScreen } from '../src/ui';

export default function SessionExpiredScreen() {
  const router = useRouter();
  const { error, signOut } = useMobileSession();
  const [busy, setBusy] = useState(false);
  const signInAgain = async () => {
    setBusy(true);
    try {
      await purgeMobilePrivateState();
      await signOut();
      router.replace('/tenant');
    } finally {
      setBusy(false);
    }
  };
  return (
    <StateScreen
      busy={busy}
      code="AUTH_SESSION_EXPIRED"
      contextRows={[
        ['Session', 'Expired'],
        ['Private local data', 'Cleared before sign-in'],
      ]}
      contextTitle="Session protection"
      icon="lock-outline"
      message={error ?? 'Your session is no longer valid. Private local data will be cleared.'}
      primaryAction={
        <ActionButton
          icon="login"
          label="Sign in again"
          loading={busy}
          onPress={() => void signInAgain()}
        />
      }
      title="Session expired"
    />
  );
}

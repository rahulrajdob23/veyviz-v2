import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useMobileSession } from '../src/providers/SessionProvider';
import { purgeMobilePrivateState } from '../src/features/session/sessionPurge';
import { ActionButton, StateScreen } from '../src/ui';

export default function OfflineScreen() {
  const router = useRouter();
  const session = useMobileSession();
  const [busy, setBusy] = useState<'retry' | 'sign-out'>();
  const retry = async () => {
    setBusy('retry');
    try {
      await session.reload();
      router.replace('/');
    } finally {
      setBusy(undefined);
    }
  };
  const signOut = async () => {
    setBusy('sign-out');
    try {
      await purgeMobilePrivateState();
      await session.signOut();
      router.replace('/tenant');
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <StateScreen
      busy={Boolean(busy)}
      code="NETWORK_OFFLINE"
      contextRows={[
        ['Live feeds', 'Unavailable'],
        ['Session check', 'Waiting for connection'],
      ]}
      contextTitle="Connection status"
      message="Veyviz could not confirm your session or site access. Reconnect and try again."
      primaryAction={
        <ActionButton
          disabled={Boolean(busy)}
          label="Retry connection"
          loading={busy === 'retry'}
          onPress={() => void retry()}
        />
      }
      secondaryAction={
        <ActionButton
          disabled={Boolean(busy)}
          label="Sign out"
          loading={busy === 'sign-out'}
          onPress={() => void signOut()}
          variant="secondary"
        />
      }
      title="Connection required"
      tone="warning"
    />
  );
}

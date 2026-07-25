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
        ['Alerts', 'Not updating'],
        ['Session check', 'Waiting for connection'],
      ]}
      contextTitle="Connection status"
      icon="wifi-off"
      message="Veyviz could not reach the network to confirm your sign-in or your site access. Nothing shown here is live. Reconnect and try again."
      primaryAction={
        <ActionButton
          disabled={Boolean(busy)}
          icon="refresh"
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

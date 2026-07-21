import { Redirect } from 'expo-router';
import { BootstrapGate } from '../src/navigation/BootstrapGate';
import { useMobileSession } from '../src/providers/SessionProvider';

export default function Index() {
  const session = useMobileSession();
  if (session.status === 'signed-out') return <Redirect href="/tenant" />;
  return <BootstrapGate />;
}

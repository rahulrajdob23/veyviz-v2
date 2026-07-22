import { ScopeProvider } from '../src/providers/ScopeProvider';
import { SessionProvider } from '../src/providers/SessionProvider';
import { TenantProvider } from '../src/providers/TenantProvider';
import { LiveLifecycleBridge } from '../src/features/live/LiveLifecycleBridge';
import { Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <SessionProvider>
      <TenantProvider>
        <ScopeProvider>
          <LiveLifecycleBridge />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="login" />
            <Stack.Screen name="tenant" />
            <Stack.Screen name="site" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="offline" />
            <Stack.Screen name="session-expired" />
            <Stack.Screen name="notifications" />
            <Stack.Screen name="settings" />
          </Stack>
        </ScopeProvider>
      </TenantProvider>
    </SessionProvider>
  );
}

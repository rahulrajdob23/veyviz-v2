import { ScopeProvider } from '../src/providers/ScopeProvider';
import { SessionProvider } from '../src/providers/SessionProvider';
import { TenantProvider } from '../src/providers/TenantProvider';
import { Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <SessionProvider>
      <TenantProvider>
        <ScopeProvider>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="login" />
            <Stack.Screen name="tenant" />
            <Stack.Screen name="site" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="offline" />
            <Stack.Screen name="session-expired" />
          </Stack>
        </ScopeProvider>
      </TenantProvider>
    </SessionProvider>
  );
}

import React from 'react';
import { ScopeProvider } from '../src/providers/ScopeProvider';
import {
  SessionProvider,
  useMobileSession,
  type MobileSessionState,
} from '../src/providers/SessionProvider';
import { TenantProvider } from '../src/providers/TenantProvider';
import { LiveLifecycleBridge } from '../src/features/live/LiveLifecycleBridge';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Stack, useRouter, useSegments } from 'expo-router';

type ProtectedRouteGuardDecision =
  | Readonly<{ allow: true }>
  | Readonly<{
      allow: false;
      href?: '/tenant' | '/offline' | '/session-expired';
    }>;

const PUBLIC_ROOT_SEGMENTS = new Set(['index', 'tenant', 'login', 'offline', 'session-expired']);

/**
 * `SafeAreaProvider` has to wrap everything. The tab bar and several screens
 * read safe-area insets, and without a provider those reads return zero — which
 * collapsed the bottom tab bar to no height at all on device, leaving the app
 * with no way to change tabs.
 */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <TenantProvider>
          <ScopeProvider>
            <LiveLifecycleBridge />
            <SessionRouteBoundary>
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
            </SessionRouteBoundary>
          </ScopeProvider>
        </TenantProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}

function SessionRouteBoundary({ children }: { children: React.ReactNode }) {
  const session = useMobileSession();
  const router = useRouter();
  const segments = useSegments();
  const decision = resolveProtectedRouteGuard(session, segments[0]);
  const redirect = decision.allow ? undefined : decision.href;

  React.useEffect(() => {
    if (redirect) router.replace(redirect);
  }, [redirect, router]);

  return decision.allow ? children : null;
}

export function resolveProtectedRouteGuard(
  session: MobileSessionState,
  rootSegment?: string,
): ProtectedRouteGuardDecision {
  if (!rootSegment || PUBLIC_ROOT_SEGMENTS.has(rootSegment)) return { allow: true };
  if (session.status === 'loading') return { allow: false };
  if (session.status === 'signed-out') return { allow: false, href: '/tenant' };
  if (session.status === 'error') {
    return {
      allow: false,
      href: session.failure === 'offline' ? '/offline' : '/session-expired',
    };
  }
  if (!session.session.tenantId?.trim()) return { allow: false, href: '/tenant' };
  return { allow: true };
}

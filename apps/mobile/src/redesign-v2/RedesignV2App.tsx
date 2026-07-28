import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/inter';

import { NativeLiveGridPlaybackPool } from '../native/media/nativeLiveGridPlaybackPool';
import { NativeMobileAlertAcknowledgementRuntime } from '../services/mobileAlertAcknowledgementRuntime';
import { createExpoAlertEvidenceRuntimeFromEnv } from '../services/mobileAlertEvidenceRuntime';
import { NativeMobileLnprTriageRuntime } from '../services/mobileLnprTriageRuntime';
import { createExpoRecordingPlaybackRuntimeFromEnv } from '../services/mobileRecordingPlaybackRuntime';
import type { AuthSession } from '../services/veyvizPorts';
import { createBiometricFlagStorage } from './auth/protectedStorage';
import { SplashScreen } from './auth/SplashScreen';
import {
  useAuthController,
  type AuthController,
  type AuthControllerDependencies,
} from './auth/useAuthController';
import { ErrorState, LoadingSkeleton } from './design-system/components';
import { ThemeProvider, useTheme, type ThemeScheme } from './design-system/theme';
import { isThemeScheme, THEME_KEY } from './more/settingsModel';
import { RootNavigator } from './navigation/RootNavigator';
import { resolveAccess } from './state/accessResolution';
import { CapabilityProvider } from './state/CapabilityContext';
import { ReduceMotionProvider } from './state/ReduceMotionContext';
import { ServicesProvider, type ServiceNameMaps, type Services } from './state/ServicesContext';
import { ScopeProvider } from './state/ScopeContext';

const GestureRootView = GestureHandlerRootView as React.ComponentType<
  React.PropsWithChildren<ViewProps>
>;

export type RedesignV2AppProps = {
  auth?: AuthControllerDependencies;
  scheme?: ThemeScheme;
};

type NamedRow = { id: string; name?: string };
type ServiceRows = {
  sites: NamedRow[];
  cameras: NamedRow[];
  zones: NamedRow[];
};
type ServiceLoad =
  | { status: 'loading' }
  | { status: 'denied' }
  | { status: 'error' }
  | {
      status: 'ready';
      access: ReturnType<typeof resolveAccess>;
      displayName: string;
      rows: ServiceRows;
    };

function nameMap(rows: NamedRow[]): ReadonlyMap<string, string> {
  return new Map(
    rows
      .map((row) => [row.id.trim(), row.name?.trim()] as const)
      .filter((row): row is readonly [string, string] => Boolean(row[0] && row[1])),
  );
}

function buildServiceNames(rows: ServiceRows): ServiceNameMaps {
  return {
    camera: nameMap(rows.cameras),
    site: nameMap(rows.sites),
    zone: nameMap(rows.zones),
  };
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

function AuthenticatedApp({
  controller,
  session,
}: {
  controller: AuthController;
  session: AuthSession;
}) {
  const theme = useTheme();
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<ServiceLoad>({ status: 'loading' });
  const runtimes = useMemo(
    () => ({
      evidenceRuntime: createExpoAlertEvidenceRuntimeFromEnv(),
      playbackRuntime: createExpoRecordingPlaybackRuntimeFromEnv(() => undefined),
      livePool: new NativeLiveGridPlaybackPool({
        api: controller.api,
        sessions: controller.sessions,
        maxSessions: 6,
      }),
      triageRuntime: new NativeMobileLnprTriageRuntime({
        api: controller.api,
        secureStorage: controller.secureStorage,
      }),
      acknowledgement: new NativeMobileAlertAcknowledgementRuntime({
        api: controller.api,
        secureStorage: controller.secureStorage,
      }),
    }),
    [controller.api, controller.secureStorage, controller.sessions],
  );

  useEffect(() => {
    let cancelled = false;
    setLoaded({ status: 'loading' });
    void (async () => {
      const [access, sites, cameras, zones] = await Promise.all([
        controller.api.me(session),
        controller.api.listSites(session),
        controller.api.getCameras(session),
        controller.api.listZones(session),
      ]);
      if (cancelled) return;
      const results = [access, sites, cameras, zones];
      if (results.some((result) => !result.ok && statusOf(result.error) === 401)) {
        await controller.requestReauth();
        return;
      }
      if (!access.ok) {
        setLoaded({ status: statusOf(access.error) === 403 ? 'denied' : 'error' });
        return;
      }
      const resolved = resolveAccess(access.data);
      if (resolved.granted.length === 0) {
        setLoaded({ status: 'denied' });
        return;
      }
      setLoaded({
        status: 'ready',
        access: resolved,
        displayName: access.data.displayName?.trim() ?? '',
        rows: {
          sites: sites.ok ? sites.data : [],
          cameras: cameras.ok ? cameras.data : [],
          zones: zones.ok ? zones.data : [],
        },
      });
    })().catch(() => {
      if (!cancelled) setLoaded({ status: 'error' });
    });
    return () => {
      cancelled = true;
    };
  }, [controller, revision, session]);

  if (loaded.status === 'loading') {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <LoadingSkeleton lines={4} />
      </View>
    );
  }

  if (loaded.status === 'denied') {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <ErrorState
          title={'No mobile access'}
          body={
            'This account has no mobile capabilities. Ask an administrator to review its permissions.'
          }
        />
      </View>
    );
  }

  if (loaded.status === 'error') {
    return (
      <View style={[styles.app, { backgroundColor: theme.color.bg }]}>
        <ErrorState
          title={'Unable to load your account'}
          body={'Check your connection and try again.'}
          onRetry={() => setRevision((value) => value + 1)}
        />
      </View>
    );
  }

  const sites = loaded.rows.sites
    .map((site) => ({ id: site.id.trim(), name: site.name?.trim() ?? '' }))
    .filter((site) => site.id && site.name);
  const services: Services = {
    api: controller.api,
    session,
    sessions: controller.sessions,
    evidenceRuntime: runtimes.evidenceRuntime,
    playbackRuntime: runtimes.playbackRuntime,
    livePool: runtimes.livePool,
    triageRuntime: runtimes.triageRuntime,
    acknowledgement: runtimes.acknowledgement,
    biometric: controller.biometric,
    access: loaded.access,
    names: buildServiceNames(loaded.rows),
    sites,
    workspaces: controller.workspaces,
    activeWorkspaceId: session.tenantId?.trim() || null,
    accountLabel: loaded.displayName || controller.account?.email || '',
    onOpenAccount: () => void controller.switchAccount(),
    onSelectWorkspace: (workspace) => {
      const email = controller.account?.email;
      if (!email) return;
      void controller.requestReauth().then(() =>
        controller.selectAccount({
          tenantId: workspace.tenantId,
          tenantLabel: workspace.displayLabel,
          email,
        }),
      );
    },
    onRequestReauth: controller.requestReauth,
    onSignOut: () => void controller.signOut(),
  };

  return (
    <ServicesProvider value={services}>
      <CapabilityProvider granted={services.access.granted}>
        <ScopeProvider>
          <RootNavigator controller={controller} />
        </ScopeProvider>
      </CapabilityProvider>
    </ServicesProvider>
  );
}

function ResolvedApp({ controller }: { controller: AuthController }) {
  if (controller.destination?.route === 'Tabs' && controller.session) {
    return <AuthenticatedApp controller={controller} session={controller.session} />;
  }
  return <RootNavigator controller={controller} />;
}

// The design's default is light and the owner changes it in Settings, so the
// only thing that overrides the default here is that stored choice. The phone's
// own colour scheme is deliberately not consulted - reading useColorScheme() is
// what made the app dark whenever the phone was.
function useStoredScheme(): ThemeScheme | undefined {
  const [stored, setStored] = useState<ThemeScheme | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void createBiometricFlagStorage()
      .getItemAsync(THEME_KEY)
      .then((value) => {
        if (!cancelled && isThemeScheme(value)) setStored(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return stored;
}

export function RedesignV2App({ auth, scheme }: RedesignV2AppProps = {}) {
  const storedScheme = useStoredScheme();
  const activeScheme = scheme ?? storedScheme;
  const controller = useAuthController(auth);
  // A font pop on first paint is worse than a slightly longer splash: every
  // screen renders Inter, so nothing else in the tree renders until it is
  // loaded, not just the top-level app shell.
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
  });

  return (
    <GestureRootView style={styles.app}>
      <ThemeProvider scheme={activeScheme}>
        <ReduceMotionProvider>
          {fontsLoaded ? <ResolvedApp controller={controller} /> : <SplashScreen />}
        </ReduceMotionProvider>
      </ThemeProvider>
    </GestureRootView>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
});

export default RedesignV2App;

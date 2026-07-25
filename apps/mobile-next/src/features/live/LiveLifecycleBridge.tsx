import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as Network from 'expo-network';
import { liveCoordinator } from '../../../app/runtime';
import {
  isTerminalSessionFailure,
  useMobileSession,
  type MobileSessionFailure,
} from '../../providers/SessionProvider';

/** Owns application/network transitions for the single shared Live coordinator. */
export function LiveLifecycleBridge() {
  const session = useMobileSession();
  const currentAppState = React.useRef<AppStateStatus>(AppState.currentState);

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      currentAppState.current = nextState;
      void liveCoordinator.handleAppStateChange(
        nextState === 'active' ? 'active' : nextState === 'inactive' ? 'inactive' : 'background',
      );
    });
    return () => subscription.remove();
  }, []);

  React.useEffect(() => {
    // Signing out shuts the coordinator down, and nothing else starts it again.
    // Signing back in without ever leaving the app therefore left Live showing
    // "Starting live view" forever — the tiles were visible, the coordinator was
    // still shut, and only a force-stop cleared it. Waking it on every
    // authenticated transition costs one reconcile when it is already awake.
    if (sessionRequiresLiveResume(session.status, currentAppState.current)) {
      void liveCoordinator.handleAppStateChange('active');
    }
    if (sessionRequiresLiveShutdown(session.status, session.failure)) {
      void clearLiveOwnership();
    }
  }, [session.failure, session.status]);

  React.useEffect(() => {
    let mounted = true;
    const apply = (state: Network.NetworkState) => {
      if (!mounted) return;
      const available = state.isConnected !== false && state.isInternetReachable !== false;
      void liveCoordinator.setNetworkAvailable(available);
    };
    void Network.getNetworkStateAsync().then(apply, () => undefined);
    const subscription = Network.addNetworkStateListener(apply);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return null;
}

export function sessionRequiresLiveResume(
  status: 'loading' | 'signed-out' | 'authenticated' | 'error',
  appState: AppStateStatus,
) {
  return status === 'authenticated' && appState === 'active';
}

export function sessionRequiresLiveShutdown(
  status: 'loading' | 'signed-out' | 'authenticated' | 'error',
  failure: MobileSessionFailure | null,
) {
  return (
    status === 'signed-out' ||
    (status === 'error' && failure !== null && isTerminalSessionFailure(failure))
  );
}

async function clearLiveOwnership() {
  await Promise.all([
    liveCoordinator.setVisibleCameras('dashboard', []),
    liveCoordinator.setVisibleCameras('live_grid', []),
    liveCoordinator.setVisibleCameras('fullscreen', []),
  ]);
  await liveCoordinator.shutdown('navigation_away');
}

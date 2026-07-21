import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as Network from 'expo-network';
import { liveCoordinator } from '../../../app/runtime';
import { useMobileSession } from '../../providers/SessionProvider';

/** Owns application/network transitions for the single shared Live coordinator. */
export function LiveLifecycleBridge() {
  const session = useMobileSession();
  const currentAppState = React.useRef<AppStateStatus>(AppState.currentState);
  const resumeAfterSessionRestore = React.useRef(AppState.currentState === 'active');

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = currentAppState.current === 'active';
      currentAppState.current = nextState;
      if (nextState === 'active') {
        resumeAfterSessionRestore.current = !wasActive;
        return;
      }
      resumeAfterSessionRestore.current = false;
      void liveCoordinator.handleAppStateChange(
        nextState === 'inactive' ? 'inactive' : 'background',
      );
    });
    return () => subscription.remove();
  }, []);

  React.useEffect(() => {
    if (
      session.status === 'authenticated' &&
      currentAppState.current === 'active' &&
      resumeAfterSessionRestore.current
    ) {
      resumeAfterSessionRestore.current = false;
      void liveCoordinator.handleAppStateChange('active');
    }
    if (session.status === 'signed-out') {
      resumeAfterSessionRestore.current = false;
      void clearLiveOwnership();
    }
  }, [session.status]);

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

async function clearLiveOwnership() {
  await Promise.all([
    liveCoordinator.setVisibleCameras('dashboard', []),
    liveCoordinator.setVisibleCameras('live_grid', []),
    liveCoordinator.setVisibleCameras('fullscreen', []),
  ]);
  await liveCoordinator.shutdown('navigation_away');
}

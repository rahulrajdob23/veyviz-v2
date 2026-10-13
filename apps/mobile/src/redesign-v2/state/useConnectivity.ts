import { useEffect, useState } from 'react';

// @react-native-community/netinfo is the standard connectivity signal on
// React Native; nothing else in this app owns one. It is loaded lazily and
// defensively - a missing or misbehaving module must never crash the app,
// and unknown connectivity must never be reported as offline, or a slow
// request gets misdiagnosed as "no network" and the real error is hidden.
type NetInfoState = { isConnected: boolean | null; isInternetReachable: boolean | null };

type NetInfoModule = {
  addEventListener(listener: (state: NetInfoState) => void): () => void;
  fetch(): Promise<NetInfoState>;
};

declare const require: (specifier: string) => NetInfoModule;

function loadNetInfo(): NetInfoModule | null {
  try {
    return require('@react-native-community/netinfo');
  } catch {
    return null;
  }
}

function isOffline(state: NetInfoState | null | undefined): boolean {
  if (!state) return false;
  if (state.isConnected === false) return true;
  return state.isInternetReachable === false;
}

// True only once the device has confirmed it has no connection. Before the
// first report, or if the connectivity module cannot be loaded, connectivity
// is unknown and is never claimed as offline.
export function useConnectivity(): boolean {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const netInfo = loadNetInfo();
    if (!netInfo) return undefined;
    let mounted = true;

    netInfo.fetch().then((state) => {
      if (mounted) setOffline(isOffline(state));
    });

    const unsubscribe = netInfo.addEventListener((state) => {
      if (mounted) setOffline(isOffline(state));
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  return offline;
}

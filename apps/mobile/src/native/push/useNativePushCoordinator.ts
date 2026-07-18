import { useEffect } from 'react';
import type { NativePushCoordinator } from './nativePushCoordinator';

export function useNativePushCoordinator(coordinator: NativePushCoordinator) {
  useEffect(() => {
    void coordinator.start();
    return () => coordinator.stop();
  }, [coordinator]);

  return coordinator;
}

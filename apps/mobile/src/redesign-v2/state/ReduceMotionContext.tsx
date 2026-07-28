import React, { createContext, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// The OS reduce-motion setting, read once at mount and kept live for a
// mid-session change (Settings > Accessibility > Remove animations). While the
// first read is in flight, motion is treated as enabled - the normal case -
// rather than flickering every screen off then on.
const ReduceMotionContext = createContext<boolean>(false);

export function ReduceMotionProvider({ children }: { children: React.ReactNode }) {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return React.createElement(ReduceMotionContext.Provider, { value: reduceMotion }, children);
}

export function useReduceMotion(): boolean {
  return useContext(ReduceMotionContext);
}

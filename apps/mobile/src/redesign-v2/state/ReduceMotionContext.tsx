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

// Every sheet in the app is a react-native <Modal> and every one of them
// hard-codes animationType="slide" (or "fade" for the one fullscreen live
// overlay) - none of them ask this context, so a phone's "remove animations"
// setting is silently ignored everywhere. Rather than each of those seven
// call sites growing its own `reduceMotion ? 'none' : 'slide'` ternary (and
// some of them inevitably getting it backwards), they share this one hook:
// `<Modal animationType={useModalAnimationType()} .../>`.
export function useModalAnimationType(base: 'slide' | 'fade' = 'slide'): 'none' | 'slide' | 'fade' {
  return useReduceMotion() ? 'none' : base;
}

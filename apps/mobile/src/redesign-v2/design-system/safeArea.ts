// apps/mobile/src/redesign-v2/design-system/safeArea.ts
import { useContext } from 'react';
import { SafeAreaInsetsContext, initialWindowMetrics } from 'react-native-safe-area-context';

export type ScreenInsets = { top: number; bottom: number; left: number; right: number };

const NO_INSETS: ScreenInsets = { top: 0, bottom: 0, left: 0, right: 0 };

function normalise(insets: Partial<ScreenInsets> | null | undefined): ScreenInsets {
  if (!insets) return NO_INSETS;
  return {
    top: insets.top ?? 0,
    bottom: insets.bottom ?? 0,
    left: insets.left ?? 0,
    right: insets.right ?? 0,
  };
}

// Every Modal in this app draws in its own native window, outside the SafeAreaView
// the rest of the interface sits in, so it gets none of that padding. Without the
// inset a sheet's last row - the last site in the scope list, the sign-out row in
// the account sheet - lands under the phone's gesture bar, where a press either
// misses or triggers a system swipe instead.
//
// Read through the context rather than useSafeAreaInsets(): that hook throws
// outright when no SafeAreaProvider is mounted, and a tree without one (a render
// test, or a screen mounted in isolation) should lose the padding, not the screen.
//
// The shape is restated here rather than imported. The package does export
// EdgeInsets, but under this project's compiler settings it resolves to `{}` at the
// use site, so `insets?.bottom` fails to typecheck wherever it is read - which is
// what four separate copies of this same workaround had each run into.
export function useScreenInsets(): ScreenInsets {
  return normalise(useContext(SafeAreaInsetsContext) as Partial<ScreenInsets> | null);
}

// The crash screen in App.tsx is drawn ABOVE the SafeAreaProvider, and has to
// be: it is what catches an interface module that throws while that provider's
// own subtree is still being built. So it has no context to read, and the hook
// above would hand it nothing. These are the insets the phone reported at
// launch, taken straight off the native module - no provider, and no waiting
// for a layout pass, which matters because SafeAreaProvider draws nothing at
// all until it has measured. Without them the crash screen's only way out, its
// button, can sit under the phone's gesture bar, where a press starts a system
// swipe instead of pressing it.
export function launchInsets(): ScreenInsets {
  return normalise(initialWindowMetrics?.insets as Partial<ScreenInsets> | undefined);
}

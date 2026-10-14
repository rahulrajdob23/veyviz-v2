type ParentNavigation = {
  navigate: (name: string, params?: unknown) => void;
  getParent?: () => unknown;
  getState?: () => { routeNames?: readonly string[] };
};

export type CrossTabNavigation = { getParent?: () => unknown };

export function navigateToTabScreen(
  navigation: CrossTabNavigation,
  tab: string,
  screen: string,
  params: Record<string, unknown> = {},
): void {
  const firstParent = navigation.getParent?.() as ParentNavigation | undefined;
  let parent = firstParent;
  for (let depth = 0; parent && depth < 4; depth += 1) {
    if (parent.getState?.().routeNames?.includes(tab)) {
      // Target the tab router, so a later render cannot replay an old root Tabs intent.
      parent.navigate(tab, { screen, params, initial: false });
      return;
    }
    parent = parent.getParent?.() as ParentNavigation | undefined;
  }
  firstParent?.navigate('Tabs', {
    screen: tab,
    initial: false,
    params: { screen, params, initial: false },
  });
}
import { CommonActions, type NavigationContainerRef, type ParamListBase } from '@react-navigation/native';


type NestedState = {
  key?: string;
  type?: string;
  routeNames?: readonly string[];
  routes?: readonly { state?: NestedState }[];
};

export function navigateFromRootToTabScreen(
  navigation: Pick<NavigationContainerRef<ParamListBase>, 'getRootState' | 'dispatch' | 'isReady'>,
  tab: string,
  screen: string,
  params: Record<string, unknown> = {},
): boolean {
  if (!navigation.isReady()) return false;
  const findTabKey = (state: NestedState | undefined, depth = 0): string | undefined => {
    if (!state || depth > 8) return undefined;
    if (state.type === 'tab' && state.routeNames?.includes(tab)) return state.key;
    for (const route of state.routes ?? []) {
      const key = findTabKey(route.state, depth + 1);
      if (key) return key;
    }
    return undefined;
  };
  const target = findTabKey(navigation.getRootState() as NestedState);
  if (!target) return false;
  navigation.dispatch({
    ...CommonActions.navigate({ name: tab, params: { screen, params, initial: false } }),
    target,
  });
  return true;
}

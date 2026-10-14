type ParentNavigation = {
  navigate: (name: string, params?: unknown) => void;
  getParent?: () => unknown;
  getState?: () => { routeNames?: readonly string[] };
};

export type CrossTabNavigation = { getParent?: () => unknown };

// A crosslink is a fresh entry even when its counted bounds equal the previous entry.
// Local setParams toggles never allocate another revision.
let alertsEntryRevision = 0;

function destinationParams(tab: string, screen: string, params: Record<string, unknown>): Record<string, unknown> {
  if (tab === 'Alerts' && screen === 'AlertDetail') return { cameraOrigin: undefined, returnTab: undefined, ...params };
  // Explicit crosslinks replace the previous incident intent, including omitted filters.
  if (tab === 'Alerts' && screen === 'AlertsList') return {
    view: 'incidents', status: undefined, cameraId: undefined, siteId: undefined,
    from: undefined, to: undefined, timeBasis: undefined, windowIntent: undefined, returnTab: undefined, ...params,
    entryRevision: alertsEntryRevision = alertsEntryRevision % Number.MAX_SAFE_INTEGER + 1,
  };
  return params;
}

export function navigateToTabScreen(
  navigation: CrossTabNavigation,
  tab: string,
  screen: string,
  params: Record<string, unknown> = {},
): void {
  params = destinationParams(tab, screen, params);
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
  params = destinationParams(tab, screen, params);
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

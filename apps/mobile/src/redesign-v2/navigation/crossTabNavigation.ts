import { CommonActions, type NavigationAction, type NavigationContainerRef, type NavigationState, type ParamListBase } from '@react-navigation/native';

type ParentNavigation = {
  navigate: (name: string, params?: unknown) => void;
  getParent?: () => unknown;
  getState?: () => NavigationState;
  dispatch?: (action: NavigationAction) => void;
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

// Canonical list entries must not retain a prior detail underneath or replay its command.
function resetTabLanding(
  dispatch: (action: NavigationAction) => void,
  state: NavigationState,
  tab: string,
  screen: string,
  params: Record<string, unknown>,
): boolean {
  if (!((tab === 'Live' && screen === 'LiveGrid') || (tab === 'Alerts' && screen === 'AlertsList'))) return false;
  if (state.type !== 'tab' || !state.key || !Array.isArray(state.routes)) return false;
  const index = state.routes.findIndex((route) => route.name === tab);
  if (index < 0) return false;
  const selected = state.routes[index];
  const tabParams: Record<string, unknown> = { ...selected.params };
  for (const key of ['state', 'screen', 'params', 'initial', 'pop', 'merge', 'path']) delete tabParams[key];
  dispatch({
    ...CommonActions.reset({
      ...state,
      index,
      history: index === 0
        ? [{ type: 'route', key: selected.key }]
        : [{ type: 'route', key: state.routes[0].key }, { type: 'route', key: selected.key }],
      routes: state.routes.map((route) => route.key === selected.key ? {
        ...route,
        params: tabParams,
        state: { index: 0, routes: [{ name: screen, params }] },
      } : route),
    }),
    target: state.key,
  });
  return true;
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
    const state = parent.getState?.();
    if (state?.routeNames?.includes(tab)) {
      if (parent.dispatch && resetTabLanding(parent.dispatch, state, tab, screen, params)) return;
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
  const findTabState = (state: NestedState | undefined, depth = 0): NestedState | undefined => {
    if (!state || depth > 8) return undefined;
    if (state.type === 'tab' && state.routeNames?.includes(tab)) return state;
    for (const route of state.routes ?? []) {
      const child = findTabState(route.state, depth + 1);
      if (child) return child;
    }
    return undefined;
  };
  const state = findTabState(navigation.getRootState() as NestedState);
  if (!state?.key) return false;
  if (resetTabLanding(navigation.dispatch, state as NavigationState, tab, screen, params)) return true;
  const target = state.key;
  navigation.dispatch({
    ...CommonActions.navigate({ name: tab, params: { screen, params, initial: false } }),
    target,
  });
  return true;
}

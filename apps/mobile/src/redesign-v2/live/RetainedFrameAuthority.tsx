import React, { createContext, useContext, useLayoutEffect } from 'react';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';

const FrameAuthority = createContext<string | undefined>(undefined);

export function RetainedFrameAuthority({ children }: { children: React.ReactNode }) {
  const { livePool, session, access, activeWorkspaceId } = useServices();
  const { scope, scopeReady } = useScope();
  const authority = JSON.stringify([session.principalId, session.tenantId, session.sessionId,
    activeWorkspaceId, access.accessRevision, [...access.granted].sort(), scopeReady,
    scope.kind === 'site' ? scope.siteId : 'all-sites']);
  useLayoutEffect(() => {
    livePool.activatePreviewFrames?.(authority);
    return () => livePool.clearPreviewFrames?.(authority);
  }, [authority, livePool]);
  return <FrameAuthority.Provider value={authority}>{children}</FrameAuthority.Provider>;
}

export function useRetainedFrameAuthority() { return useContext(FrameAuthority); }

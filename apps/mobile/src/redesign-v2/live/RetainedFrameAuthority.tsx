import React, { createContext, useContext, useLayoutEffect } from 'react';
import { useScope } from '../state/ScopeContext';
import { useServices } from '../state/ServicesContext';
import { resolveMobileApiBaseUrl } from '../../services/mobileServerEndpoints';

const FrameAuthority = createContext<string | undefined>(undefined);

export function RetainedFrameAuthority({ children }: { children: React.ReactNode }) {
  const { livePool, session, access, activeWorkspaceId } = useServices();
  const { scope, scopeReady } = useScope();
  const principal = session.principalId?.trim();
  const tenant = session.tenantId?.trim();
  const pictureScope = principal && tenant && tenant === activeWorkspaceId && access.granted.includes('live')
    ? JSON.stringify([resolveMobileApiBaseUrl(), tenant, principal]) : null;
  const authority = JSON.stringify([session.principalId, session.tenantId, session.sessionId,
    activeWorkspaceId, access.accessRevision, [...access.granted].sort(), scopeReady,
    scope.kind === 'site' ? scope.siteId : 'all-sites']);
  useLayoutEffect(() => {
    livePool.activatePreviewFrames?.(authority, pictureScope);
    return () => livePool.clearPreviewFrames?.(authority);
  }, [authority, livePool, pictureScope]);
  return <FrameAuthority.Provider value={authority}>{children}</FrameAuthority.Provider>;
}

export function useRetainedFrameAuthority() { return useContext(FrameAuthority); }

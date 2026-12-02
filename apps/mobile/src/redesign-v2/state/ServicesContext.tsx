import React, { createContext, useContext } from 'react';

import type { NativeLiveGridPlaybackPool } from '../../native/media/nativeLiveGridPlaybackPool';
import type { NativeMobileAlertAcknowledgementRuntime } from '../../services/mobileAlertAcknowledgementRuntime';
import type { ExpoAlertEvidenceRuntime } from '../../services/mobileAlertEvidenceRuntime';
import type { NativeMobileLnprTriageRuntime } from '../../services/mobileLnprTriageRuntime';
import type { NativeMobileSessionRuntime } from '../../services/mobileSessionRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { BiometricSessionStore } from '../auth/biometricStore';
import type { ResolvedAccess } from './accessResolution';
import type { NameMaps } from './records';

// The same three maps every projection reads, under the name the services
// context has always called them. Declared as an alias rather than a sixth
// hand-written copy of the shape: `buildNameMaps` produces exactly this, and a
// separate declaration is how the two would eventually be allowed to disagree.
export type ServiceNameMaps = NameMaps;

export type InitialWorkspaceInventory = {
  receivedAt: number;
  sites: Awaited<ReturnType<VeyvizApiPorts['listSites']>>;
  cameras: Awaited<ReturnType<VeyvizApiPorts['getCameras']>>;
  zones: Awaited<ReturnType<VeyvizApiPorts['listZones']>>;
};

export type Services = {
  api: VeyvizApiPorts;
  session: AuthSession;
  sessions: NativeMobileSessionRuntime;
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  // No recording playback runtime here. It delivers its source through a
  // callback fixed when it is built, so one shared instance can only ever feed
  // one screen; the screen that plays recordings builds its own with its own
  // sink. A shared one would be a handle that looks usable and delivers nothing.
  livePool: NativeLiveGridPlaybackPool;
  triageRuntime: NativeMobileLnprTriageRuntime;
  acknowledgement: NativeMobileAlertAcknowledgementRuntime;
  biometric: BiometricSessionStore;
  access: ResolvedAccess;
  checkingForegroundAccess?: boolean;
  names: ServiceNameMaps;
  sites: Array<{ id: string; name: string; timezone?: string }>;
  initialWorkspaceInventory?: InitialWorkspaceInventory;
  cameraInventory?: {
    status: 'complete' | 'partial' | 'unavailable';
    total?: number;
    liveStatusUnavailable: boolean;
  };
  workspaces: Array<{ tenantId: string; displayLabel: string }>;
  activeWorkspaceId: string | null;
  accountLabel: string;
  onOpenAccount: () => void;
  onSelectWorkspace: (workspace: { tenantId: string; displayLabel: string }) => void;
  onRequestReauth: () => Promise<boolean>;
  onSignOut: () => void;
};

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({
  value,
  children,
}: {
  value: Services;
  children: React.ReactNode;
}) {
  return <ServicesContext.Provider value={value}>{children}</ServicesContext.Provider>;
}

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('useServices must be used inside ServicesProvider.');
  return services;
}

// Shared design-system pieces are rendered both inside the signed-in tree and
// on their own, so they need to reach the services without a missing provider
// being a crash. Screens that cannot function without services keep useServices.
export function useOptionalServices(): Services | null {
  return useContext(ServicesContext);
}

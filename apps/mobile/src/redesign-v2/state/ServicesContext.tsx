import React, { createContext, useContext } from 'react';

import type { NativeLiveGridPlaybackPool } from '../../native/media/nativeLiveGridPlaybackPool';
import type { NativeMobileAlertAcknowledgementRuntime } from '../../services/mobileAlertAcknowledgementRuntime';
import type { ExpoAlertEvidenceRuntime } from '../../services/mobileAlertEvidenceRuntime';
import type { NativeMobileLnprTriageRuntime } from '../../services/mobileLnprTriageRuntime';
import type { ExpoRecordingPlaybackRuntime } from '../../services/mobileRecordingPlaybackRuntime';
import type { NativeMobileSessionRuntime } from '../../services/mobileSessionRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import type { BiometricSessionStore } from '../auth/biometricStore';
import type { ResolvedAccess } from './accessResolution';

export type ServiceNameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

export type Services = {
  api: VeyvizApiPorts;
  session: AuthSession;
  sessions: NativeMobileSessionRuntime;
  evidenceRuntime: ExpoAlertEvidenceRuntime;
  playbackRuntime: ExpoRecordingPlaybackRuntime;
  livePool: NativeLiveGridPlaybackPool;
  triageRuntime: NativeMobileLnprTriageRuntime;
  acknowledgement: NativeMobileAlertAcknowledgementRuntime;
  biometric: BiometricSessionStore;
  access: ResolvedAccess;
  names: ServiceNameMaps;
  sites: Array<{ id: string; name: string }>;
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

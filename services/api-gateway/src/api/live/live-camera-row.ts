/**
 * One camera row as the topology owner returns it on `live.cameras`.
 *
 * `LiveService` and `MobileLiveService` both read this exact payload —
 * `MobileLiveService` casts the return value of `LiveService.listCameras` —
 * but each carried its own private declaration, and the two had drifted:
 *
 *   - `streamCapabilities` was `Record<string, unknown>` on one side and
 *     `{ sd?: { codec?: string } }` on the other. Only the mobile side reads
 *     it (to pick the H264 fallback codec), so the narrow shape is kept and
 *     widened with an index signature rather than dropped.
 *   - `status` was the closed union `'online' | 'offline' | 'error'` on one
 *     side and `string` on the other. The wire also sends `'unknown'`, and the
 *     union side never read the field, so `string` is the honest type. Callers
 *     that need the closed set must narrow it themselves, as the mobile
 *     projection already does.
 *
 * The row is an owner-service response cast from an untyped RPC, so every
 * field stays optional: this describes what may arrive, not what is promised.
 */
export type LiveCameraRow = {
  id?: string;
  cameraId?: string;
  agentId?: string;
  name?: string;
  site?: string;
  siteId?: string;
  siteName?: string;
  floorId?: string;
  floorLabel?: string;
  floorName?: string;
  zoneId?: string;
  zoneLabel?: string;
  zoneName?: string;
  displayOrder?: number;
  status?: string;
  healthState?: import('@veyviz/shared').CameraHealthState;
  lastFrameAt?: string | null;
  fps?: number;
  alertCount?: number;
  activeIncidentCountToday?: number | null;
  lnprEnabled?: boolean;
  streams?: {
    sd?: string;
    sdH264?: string;
    hd?: string;
  };
  streamCapabilities?: {
    sd?: { codec?: string };
    [key: string]: unknown;
  };
  streamRuntime?: {
    healthState?: import('@veyviz/shared').CameraHealthState;
    sdRunning?: boolean;
    aiHdRunning?: boolean;
    viewerHdRunning?: boolean;
    lastAppliedVersion?: number;
    lastPolicyAckAt?: number;
    lastError?: string;
    viewerPeer?: {
      version?: number;
      variants?: Array<'sd' | 'hd_source'>;
      routes?: Array<'p2p' | 'turn'>;
      variantReady?: { sd?: boolean; hd_source?: boolean };
      running: boolean;
      ready: boolean;
      bootId?: string;
      configVersion?: string;
      signalingScope?: 'camera';
      reportedAt: number;
    };
    directFeed?: {
      active?: boolean;
      running?: boolean;
      bindHost?: string;
      rtspPort?: number;
      lastError?: string;
      lastErrorDetail?: string;
      appliedClients?: string[];
      lastTicketAcceptedAt?: number;
      lastDenyReason?: string;
      authHeartbeatAt?: number;
      authSessions?: number;
      kickedTotal?: number;
      controlPlaneAgeSec?: number;
      jwksKid?: string;
    };
  };
};

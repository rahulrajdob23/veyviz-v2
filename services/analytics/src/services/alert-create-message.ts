/**
 * The one shape this service sends to `alerts.create`.
 *
 * There were three producers here and three different ideas of the shape: the
 * AI-rule and LPR paths shared one declaration that was missing `category`, the
 * camera-offline watcher had its own with `category` and `severity` required, and
 * the publish-ticket watcher sent an untyped object literal. Each is cast onto its
 * own type at the call, so nothing ever compared them and the drift was free.
 *
 * The fields mirror `AlertCreateInput` in the alerts service, which is what
 * actually reads this message. Anything not listed here is dropped on arrival —
 * `zoneName`, for one, which `create` resolves from the camera document instead.
 */
export type AlertCreateMessage = {
  tenantId: string;
  internalToken?: string;
  body: {
    id?: string;
    cameraId: string;
    cameraName?: string;
    ts: number;
    type: string;
    category?: string;
    severity?: string;
    agentId?: string;
    siteId?: string;
    zoneId?: string;
    floorId?: string;
    payload?: Record<string, unknown>;
    snapshotUrl?: string;
    snapshotBucket?: string;
    snapshotObjectKey?: string;
    alertRecordingUrl?: string;
    alertRecordingBucket?: string;
    alertRecordingObjectKey?: string;
    watchlistPersonId?: string;
  };
};

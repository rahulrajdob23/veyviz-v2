import type { AlertEntity } from './models/alert.model';
import { readableAlertSummary } from './incident-grouping';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';

export type IncidentListEvent = Pick<
  AlertEntity,
  | 'id'
  | 'tenantId'
  | 'cameraId'
  | 'ts'
  | 'payload'
  | 'snapshotUrl'
  | 'snapshotBucket'
  | 'snapshotObjectKey'
  | 'snapshotStoredObject'
  | 'snapshotUploadGrantId'
  | 'snapshotContentType'
  | 'snapshotSizeBytes'
  | 'alertRecordingUrl'
  | 'alertRecordingBucket'
  | 'alertRecordingObjectKey'
  | 'alertRecordingStoredObject'
  | 'alertRecordingUploadGrantId'
  | 'alertRecordingContentType'
  | 'alertRecordingSizeBytes'
  | 'watchlistPersonId'
  | 'alertTags'
> & { mongoId: string };

function pick(record: Record<string, unknown> | undefined, keys: string[]) {
  return Object.fromEntries(
    keys
      .filter(
        (key) =>
          record?.[key] !== undefined &&
          (record[key] === null ||
            ['string', 'number', 'boolean'].includes(typeof record[key])),
      )
      .map((key) => [key, record![key]]),
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function incidentListPayload(
  payload: Record<string, unknown>,
  type: string,
  configuredLabel?: string,
) {
  const result = pick(payload, [
    'incidentSummary',
    'sourceSystem',
    'messageContract',
    'messageId',
    'lifecycleStage',
    'title',
  ]);
  result.summary = readableAlertSummary(payload, type, configuredLabel);
  if (isTestReplay(payload)) result.testReplay = true;
  const aiRule = record(payload.aiRule);
  if (aiRule) {
    result.aiRule = {
      ...pick(aiRule, [
        'ruleId',
        'ruleName',
        'intent',
        'geometryId',
        'calibrationVersion',
        'criteriaHash',
        'criteriaSummary',
        'criteriaRevisionId',
        'thresholdType',
      ]),
      metrics: pick(record(aiRule.metrics), [
        'queueDepth',
        'occupancy',
        'subjectCount',
        'dwellSeconds',
      ]),
      thresholds: pick(record(aiRule.thresholds), [
        'queueDepthThreshold',
        'crowdThreshold',
        'dwellThresholdSeconds',
        'presenceThreshold',
      ]),
    };
  }
  return result;
}

export function incidentListEvent(
  alert: AlertEntity & { _id?: { toString(): string } },
  id: string,
  payload: Record<string, unknown>,
): IncidentListEvent | undefined {
  const mongoId = alert._id?.toString();
  if (!mongoId || !/^[0-9a-f]{24}$/i.test(mongoId)) return undefined;
  const mediaKeys = [
    'snapshotUrl',
    'snapshotBucket',
    'snapshotObjectKey',
    'alertRecordingUrl',
    'alertRecordingBucket',
    'alertRecordingObjectKey',
  ];
  const source = alert as unknown as Record<string, unknown>;
  const media = Object.fromEntries(
    mediaKeys.map((key) => [key, source[key] ?? payload[key]]),
  );
  // Internal owner projection only. Public serializers emit authorized Gateway paths.
  const retainedMedia: Partial<IncidentListEvent> = {};
  for (const kind of ['snapshot', 'alertRecording'] as const) {
    const reference = kind === 'snapshot' ? alert.snapshotStoredObject : alert.alertRecordingStoredObject;
    if (!reference) continue;
    Object.assign(retainedMedia, {
      [kind + 'StoredObject']: pick(reference as unknown as Record<string, unknown>, ['owner', 'provider', 'bindingId', 'bindingRevision', 'tenantId', 'cameraId', 'bucketName', 'objectKey', 'version']),
      ...pick(source, [kind + 'UploadGrantId', kind + 'ContentType', kind + 'SizeBytes']),
    });
  }
  return {
    id,
    tenantId: alert.tenantId,
    cameraId: alert.cameraId,
    ts: alert.ts,
    mongoId: mongoId.toLowerCase(),
    payload: incidentListPayload(payload, alert.type, alert.typeLabel),
    ...pick(media, mediaKeys),
    ...retainedMedia,
    ...pick(source, ['watchlistPersonId']),
    ...(alert.alertTags ? { alertTags: alert.alertTags } : {}),
  };
}

/** Mongo ObjectId hex order matches the existing (ts, _id) descending reader. */
export function latestIncidentListEvent(event: IncidentListEvent) {
  return {
    $or: [
      { $gt: [event.ts, '$listProjection.latestEvent.ts'] },
      {
        $and: [
          { $eq: [event.ts, '$listProjection.latestEvent.ts'] },
          {
            $gt: [
              { $literal: event.mongoId },
              '$listProjection.latestEvent.mongoId',
            ],
          },
        ],
      },
    ],
  };
}

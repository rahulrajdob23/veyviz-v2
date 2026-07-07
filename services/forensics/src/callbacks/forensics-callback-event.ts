import { createHash, randomUUID } from 'node:crypto';
import {
  ForensicsCallbackEventSchema,
  ForensicsCallbackHistoryItemSchema,
  ForensicsEvidenceMetadataSchema,
  ForensicsFaceRefSchema,
  ForensicsTaskErrorSchema,
  type ForensicsCallback,
  type ForensicsCallbackClient,
  type ForensicsCallbackEvent,
  type ForensicsCallbackHistoryItem,
  type ForensicsCallbackResult,
  type ForensicsEvidenceMetadata,
  type ForensicsFaceRef,
  type ForensicsResult,
  type ForensicsSearchPerson,
  type ForensicsSearchSource,
  type ForensicsSourceSnapshot,
  type ForensicsTaskError,
} from '../services/forensics.types';

type CallbackNormalizationContext = {
  searchId: string;
  taskId: string;
  personId?: string;
  personName?: string;
  callbackEventId?: string;
  receivedAt?: string;
  processedAt?: string;
  callbackClient?: ForensicsCallbackClient;
  rawPayloadSnapshot?: unknown;
  rawPayloadText?: string;
  requestSnapshot?: {
    source?: ForensicsSearchSource;
    person?: SearchPersonSnapshot;
    requestId?: string;
  };
  sourceSnapshot?: ForensicsSourceSnapshot;
};

type CallbackHistoryItemOptions = {
  outcome?: 'accepted' | 'rejected';
  rejectionReason?: string;
  processedAt?: string;
};

type SearchPersonSnapshot = Pick<
  ForensicsSearchPerson,
  'personId' | 'personName' | 'faceUrl'
>;

function normalizeResult(
  input: ForensicsCallbackResult,
  context: CallbackNormalizationContext,
  index: number,
): ForensicsResult {
  const evidenceRefs = normalizeEvidenceRefs({
    callbackEventId: context.callbackEventId,
    resultId: input.id ?? input.externalId ?? `${context.taskId}:${index + 1}`,
    taskId: context.taskId,
    personId: input.personId,
    personName: input.personName ?? context.personName,
    capturedAt: input.capturedAt,
    frameUrl: input.frameUrl,
    snippetUrl: input.snippetUrl,
    recordingUrl: input.recordingUrl,
    sourceSnapshot: input.sourceSnapshot ?? context.sourceSnapshot,
    evidenceRefs: input.evidenceRefs,
  });

  const faceRefs = normalizeFaceRefs(input.faceRefs);

  return {
    id: input.id ?? input.externalId ?? `${context.taskId}:${index + 1}`,
    personId: input.personId,
    personName: input.personName ?? context.personName ?? input.personId,
    confidence: input.confidence,
    capturedAt: input.capturedAt,
    cameraId: input.cameraId,
    cameraName: input.cameraName,
    zoneId: input.zoneId,
    siteId: input.siteId,
    frameUrl: input.frameUrl,
    snippetUrl: input.snippetUrl,
    recordingUrl: input.recordingUrl,
    description: input.description,
    evidenceRefs,
    faceRefs,
    sourceSnapshot: input.sourceSnapshot ?? context.sourceSnapshot,
    callbackEventId: context.callbackEventId,
    taskId: context.taskId,
  };
}

function normalizeEvidenceRefs(input: {
  callbackEventId?: string;
  resultId?: string;
  taskId: string;
  personId: string;
  personName?: string;
  capturedAt?: string;
  frameUrl?: string;
  snippetUrl?: string;
  recordingUrl?: string;
  sourceSnapshot?: ForensicsSourceSnapshot;
  evidenceRefs?: ForensicsEvidenceMetadata[];
}): ForensicsEvidenceMetadata[] {
  const refs: ForensicsEvidenceMetadata[] = [
    ...(input.evidenceRefs ?? []),
  ].map((ref) => ForensicsEvidenceMetadataSchema.parse(ref));

  const derived: ForensicsEvidenceMetadata[] = [];
  if (input.frameUrl) {
    derived.push({
      evidenceId: `${input.taskId}:frame`,
      kind: 'frame',
      url: input.frameUrl,
      label: input.personName ? `${input.personName} frame` : 'frame',
      capturedAt: input.capturedAt,
      taskId: input.taskId,
      resultId: input.resultId,
      personId: input.personId,
      sourceId: input.callbackEventId,
    });
  }
  if (input.snippetUrl) {
    derived.push({
      evidenceId: `${input.taskId}:snippet`,
      kind: 'snippet',
      url: input.snippetUrl,
      label: input.personName ? `${input.personName} snippet` : 'snippet',
      capturedAt: input.capturedAt,
      taskId: input.taskId,
      resultId: input.resultId,
      personId: input.personId,
      sourceId: input.callbackEventId,
    });
  }
  if (input.recordingUrl) {
    derived.push({
      evidenceId: `${input.taskId}:recording`,
      kind: 'recording',
      url: input.recordingUrl,
      label: input.personName ? `${input.personName} recording` : 'recording',
      capturedAt: input.capturedAt,
      taskId: input.taskId,
      resultId: input.resultId,
      personId: input.personId,
      sourceId: input.callbackEventId,
    });
  }
  if (input.sourceSnapshot) {
    derived.push({
      evidenceId: `${input.taskId}:source-snapshot`,
      kind: 'sourceSnapshot',
      label: input.sourceSnapshot.label ?? 'source snapshot',
      url: input.sourceSnapshot.url,
      snapshotUrl:
        input.sourceSnapshot.frameUrl ??
        input.sourceSnapshot.snippetUrl ??
        input.sourceSnapshot.recordingUrl ??
        input.sourceSnapshot.url,
      capturedAt: input.sourceSnapshot.capturedAt,
      taskId: input.taskId,
      resultId: input.resultId,
      personId: input.personId,
      sourceId: input.callbackEventId,
    });
  }

  return dedupeEvidenceRefs([...refs, ...derived]);
}

function normalizeFaceRefs(input: ForensicsFaceRef[] | undefined): ForensicsFaceRef[] {
  return dedupeFaceRefs((input ?? []).map((ref) => ForensicsFaceRefSchema.parse(ref)));
}

export function normalizeForensicsCallbackResults(
  task: {
    taskId: string;
    personId: string;
    personName: string;
    sourceSnapshot?: ForensicsSourceSnapshot;
  },
  results: ForensicsCallback['results'] | undefined,
  text?: string,
  callbackEventId?: string,
): ForensicsResult[] {
  if (results?.length) {
    return results.map((result, index) =>
      normalizeResult(
        {
          ...result,
          sourceSnapshot: result.sourceSnapshot ?? task.sourceSnapshot,
          callbackEventId: result.callbackEventId ?? callbackEventId,
          taskId: result.taskId ?? task.taskId,
        },
        {
          searchId: '',
          taskId: task.taskId,
          personId: task.personId,
          personName: task.personName,
          callbackEventId,
          sourceSnapshot: task.sourceSnapshot,
        },
        index,
      ),
    );
  }

  if (text?.trim()) {
    return [
      {
        id: `${task.taskId}:fallback`,
        personId: task.personId,
        personName: task.personName,
        description: text.trim(),
        sourceSnapshot: task.sourceSnapshot,
        callbackEventId,
        taskId: task.taskId,
        evidenceRefs: task.sourceSnapshot
          ? normalizeEvidenceRefs({
              taskId: task.taskId,
              personId: task.personId,
              personName: task.personName,
              sourceSnapshot: task.sourceSnapshot,
              callbackEventId,
            })
          : [],
        faceRefs: [],
      },
    ];
  }

  return [];
}

export function normalizeForensicsCallbackEvent(
  input: CallbackNormalizationContext & {
    callback: ForensicsCallback;
  },
): ForensicsCallbackEvent {
  const callbackEventId = input.callbackEventId ?? input.callback.eventId ?? randomUUID();
  const taskId =
    input.callback.taskId ??
    input.callback.opId ??
    input.callback.job_id ??
    input.callback.searchId;
  if (!taskId) {
    throw new Error('taskId, opId, or job_id is required');
  }
  const normalizedResults = normalizeForensicsCallbackResults(
    {
      taskId,
      personId:
        input.requestSnapshot?.person?.personId ??
        input.personId ??
        input.callback.searchId,
      personName:
        input.requestSnapshot?.person?.personName ??
        input.personName ??
        input.callback.searchId,
      sourceSnapshot: input.sourceSnapshot,
    },
    input.callback.results,
    input.callback.text,
    callbackEventId,
  );
  const evidenceRefs = dedupeEvidenceRefs([
    ...(input.callback.evidenceRefs ?? []),
    ...(input.callback.resultRefs ?? []),
    ...normalizedResults.flatMap((result) => result.evidenceRefs ?? []),
  ]);
  const faceRefs = dedupeFaceRefs([
    ...(input.callback.faceRefs ?? []),
    ...normalizedResults.flatMap((result) => result.faceRefs ?? []),
  ]);
  const dedupeKey = buildForensicsCallbackDedupeKey({
    searchId: input.callback.searchId,
    taskId,
    status: input.callback.status,
    results: input.callback.results,
    error: input.callback.error,
    text: input.callback.text,
    rawPayloadSnapshot:
      input.rawPayloadSnapshot ?? input.callback.payloadSnapshot ?? input.callback,
  });
  const taskError = normalizeTaskError(
    input.callback.taskError ??
      (input.callback.status === 'error' || input.callback.error
        ? {
            message:
              input.callback.error ?? input.callback.text ?? 'forensics task failed',
            source: 'callback',
            eventId: callbackEventId,
            searchId: input.callback.searchId,
            taskId,
          }
        : undefined),
    callbackEventId,
    input.callback.searchId,
    taskId,
  );

  return ForensicsCallbackEventSchema.parse({
    ...input.callback,
    taskId,
    eventId: callbackEventId,
    dedupeKey,
    receivedAt: input.receivedAt ?? input.callback.receivedAt ?? new Date().toISOString(),
    processedAt: input.processedAt ?? input.callback.processedAt,
    payloadSnapshot: input.rawPayloadSnapshot ?? input.callback.payloadSnapshot ?? input.callback,
    rawPayloadText: input.rawPayloadText ?? input.callback.rawPayloadText,
    callbackClient: input.callbackClient ?? input.callback.callbackClient,
    requestSnapshot:
      input.requestSnapshot ?? input.callback.requestSnapshot ?? undefined,
    sourceSnapshot: input.sourceSnapshot ?? input.callback.sourceSnapshot,
    results: normalizedResults,
    resultRefs: evidenceRefs,
    evidenceRefs,
    faceRefs,
    taskError,
  });
}

export function buildForensicsCallbackHistoryItem(
  event: ForensicsCallbackEvent,
  options: CallbackHistoryItemOptions = {},
): ForensicsCallbackHistoryItem {
  return ForensicsCallbackHistoryItemSchema.parse({
    eventId: event.eventId,
    dedupeKey: event.dedupeKey,
    taskId: event.taskId ?? event.opId ?? event.job_id ?? event.searchId,
    status: event.status,
    outcome: options.outcome ?? event.outcome ?? 'accepted',
    receivedAt: event.receivedAt,
    processedAt: options.processedAt ?? event.processedAt,
    processorJobId: event.job_id ?? event.opId,
    resultCount: event.results?.length ?? 0,
    evidenceCount: event.evidenceRefs?.length ?? 0,
    faceRefCount: event.faceRefs?.length ?? 0,
    callbackClient: event.callbackClient,
    requestId: event.callbackClient?.requestId ?? event.requestSnapshot?.requestId,
    errorMessage: event.taskError?.message ?? event.error ?? event.text,
    rejectionReason: options.rejectionReason ?? event.rejectionReason,
    taskError: event.taskError,
    sourceSnapshot: event.sourceSnapshot,
    rawPayloadSnapshot: event.payloadSnapshot,
  });
}

export function normalizeTaskError(
  error: ForensicsTaskError | string | undefined,
  eventId?: string,
  searchId?: string,
  taskId?: string,
): ForensicsTaskError | undefined {
  if (!error) {
    return undefined;
  }
  const normalized =
    typeof error === 'string' ? { message: error } : { ...error };
  return ForensicsTaskErrorSchema.parse({
    ...normalized,
    eventId: normalized.eventId ?? eventId,
    searchId: normalized.searchId ?? searchId,
    taskId: normalized.taskId ?? taskId,
  });
}

function dedupeEvidenceRefs(
  refs: ForensicsEvidenceMetadata[],
): ForensicsEvidenceMetadata[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const parsed = ForensicsEvidenceMetadataSchema.parse(ref);
    const key = `${parsed.kind}:${parsed.evidenceId}:${parsed.url ?? parsed.snapshotUrl ?? ''}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function dedupeFaceRefs(refs: ForensicsFaceRef[]): ForensicsFaceRef[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const parsed = ForensicsFaceRefSchema.parse(ref);
    const key = `${parsed.personId}:${parsed.faceRefId ?? parsed.faceUrl ?? parsed.embeddingId ?? ''}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function buildForensicsCallbackDedupeKey(input: {
  searchId: string;
  taskId: string;
  status: ForensicsCallback['status'];
  results?: ForensicsCallback['results'];
  error?: string;
  text?: string;
  rawPayloadSnapshot?: unknown;
}): string {
  const signature = stableStringify({
    searchId: input.searchId,
    taskId: input.taskId,
    status: input.status,
    results: normalizeResultsForSignature(input.results),
    error: input.error,
    text: input.text,
    payload: normalizeForSignature(input.rawPayloadSnapshot),
  });
  return createHash('sha256').update(signature).digest('hex');
}

function normalizeResultsForSignature(
  results: ForensicsCallback['results'] | undefined,
) {
  return (results ?? [])
    .map((result) => ({
      id: result.id ?? result.externalId ?? '',
      externalId: result.externalId ?? '',
      personId: result.personId,
      personName: result.personName ?? '',
      confidence: result.confidence ?? null,
      capturedAt: result.capturedAt ?? '',
      cameraId: result.cameraId ?? '',
      cameraName: result.cameraName ?? '',
      zoneId: result.zoneId ?? '',
      siteId: result.siteId ?? '',
      frameUrl: result.frameUrl ?? '',
      snippetUrl: result.snippetUrl ?? '',
      recordingUrl: result.recordingUrl ?? '',
      description: result.description ?? '',
    }))
    .sort((left, right) =>
      stableStringify(left).localeCompare(stableStringify(right)),
    );
}

function normalizeForSignature(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForSignature(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return entries.reduce<Record<string, unknown>>((acc, [key, item]) => {
    acc[key] = normalizeForSignature(item);
    return acc;
  }, {});
}

function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForSignature(value));
}

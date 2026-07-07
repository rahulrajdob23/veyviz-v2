import {
  ForensicsCallbackEventSchema,
  ForensicsCallbackHistorySummarySchema,
  ForensicsPublicStatusSchema,
  ForensicsResultSchema,
  ForensicsSearchErrorSchema,
  ForensicsSearchPersonSchema,
  ForensicsSearchRecordSchema,
  ForensicsSearchSummarySchema,
  ForensicsSearchTaskSchema,
  ForensicsTaskListVisibilitySchema,
  ForensicsTaskSummarySchema,
  type ForensicsCallbackEvent,
  type ForensicsCallbackHistoryItem,
  type ForensicsCallbackHistorySummary,
  type ForensicsEvidenceMetadata,
  type ForensicsFaceRef,
  type ForensicsPublicStatus,
  type ForensicsResult,
  type ForensicsSearchError,
  type ForensicsSearchPerson,
  type ForensicsSearchRecord,
  type ForensicsSearchSource,
  type ForensicsSearchSummary,
  type ForensicsSearchTask,
  type ForensicsTaskListVisibility,
  type ForensicsTaskSummary,
  type ForensicsTruthfulStatus,
} from '../services/forensics.types';

type BuildForensicsReadModelInput = {
  search: {
    id: string;
    tenantId: string;
    status: ForensicsSearchRecord['status'];
    createdAt: string;
    updatedAt: string;
    completedAt?: string;
    requestId?: string;
    source: ForensicsSearchSource;
    requestedBy?: ForensicsSearchRecord['requestedBy'];
    errors: ForensicsSearchError[];
  };
  people: ForensicsSearchPerson[];
  tasks: ForensicsSearchTask[];
  results: ForensicsResult[];
  callbackEvents: ForensicsCallbackEvent[];
};

type FaceReferenceSnapshot = {
  faceRefId?: string;
  attachmentId?: string;
  faceUrl?: string;
  faceLabel?: string;
  label?: string;
  snapshotUrl?: string;
  uploadedAt?: string;
  uploadedBy?: string;
};

export function buildForensicsSearchReadModel(
  input: BuildForensicsReadModelInput,
): ForensicsSearchRecord {
  const results = normalizeResults(input.results, input.search.source);
  const callbacks = normalizeCallbackEvents(input.callbackEvents);
  const resultMap = groupByTask(results);
  const callbackMap = groupByTask(callbacks);

  const tasks = input.tasks.map((task) => {
    const taskResults = resultMap.get(task.taskId) ?? [];
    const taskCallbacks = callbackMap.get(task.taskId) ?? [];
    const taskFaceRefs = dedupeFaceRefs([
      ...collectFaceRefsFromResults(taskResults),
      ...collectFaceRefsFromEvents(taskCallbacks),
    ]);
    const taskEvidenceRefs = dedupeEvidenceRefs([
      ...collectEvidenceFromResults(taskResults),
      ...collectEvidenceFromEvents(taskCallbacks),
    ]);
    const taskReadStatus = deriveTaskTruthfulStatus(task, taskResults);
    const taskSummary = buildTaskSummary(
      task,
      taskResults,
      taskEvidenceRefs,
      taskFaceRefs,
      taskCallbacks,
      taskReadStatus,
    );
    const taskCallbackHistory = buildCallbackHistorySummary(taskCallbacks);

    return {
      ...task,
      results: taskResults,
      summary: taskSummary,
      publicStatus: buildPublicStatus(task.status, taskReadStatus, taskSummary),
      readStatus: taskReadStatus,
      callbackHistory: taskCallbackHistory,
      evidenceRefs: taskEvidenceRefs,
      faceRefs: taskFaceRefs,
      sourceSnapshot:
        task.sourceSnapshot ??
        deriveSourceSnapshot(input.search.source, taskResults[0]),
    };
  });

  const people = input.people.map((person) => ({
    ...person,
  }));
  const faceRefs = dedupeFaceRefs([
    ...collectFaceRefsFromPeople(people),
    ...collectFaceRefsFromResults(results),
    ...collectFaceRefsFromEvents(callbacks),
  ]);
  const evidenceRefs = dedupeEvidenceRefs([
    ...collectEvidenceFromPeople(people),
    ...collectEvidenceFromResults(results),
    ...collectEvidenceFromEvents(callbacks),
  ]);
  const taskStatuses = tasks.map((task) => task.status);
  const status =
    taskStatuses.length > 0
      ? aggregateSearchStatus(taskStatuses)
      : input.search.status;
  const summary = buildSearchSummary(
    tasks,
    results,
    evidenceRefs,
    faceRefs,
    callbacks,
  );
  const readStatus = deriveSearchTruthfulStatus(status, summary);
  const callbackHistory = buildCallbackHistorySummary(callbacks);
  const record: ForensicsSearchRecord = {
    id: input.search.id,
    tenantId: input.search.tenantId,
    status,
    createdAt: input.search.createdAt,
    updatedAt: input.search.updatedAt,
    requestId: input.search.requestId,
    source: input.search.source,
    requestedBy: input.search.requestedBy,
    people,
    tasks,
    results,
    errors: input.search.errors,
    summary,
    publicStatus: buildPublicStatus(status, readStatus, summary),
    readStatus,
    taskListVisibility: buildTaskListVisibility(tasks),
    callbackHistory,
    evidenceRefs,
    faceRefs,
  };

  if (input.search.completedAt) {
    (record as ForensicsSearchRecord & { completedAt?: string }).completedAt =
      input.search.completedAt;
  }

  return ForensicsSearchRecordSchema.parse(record);
}

function normalizeResults(
  results: ForensicsResult[],
  searchSource: ForensicsSearchSource,
): ForensicsResult[] {
  return results.map((result) =>
    ForensicsResultSchema.parse({
      ...result,
      evidenceRefs: dedupeEvidenceRefs(collectEvidenceFromResult(result)),
      faceRefs: dedupeFaceRefs(result.faceRefs ?? []),
      sourceSnapshot:
        result.sourceSnapshot ?? deriveSourceSnapshot(searchSource, result),
    }),
  );
}

function normalizeCallbackEvents(
  events: ForensicsCallbackEvent[],
): ForensicsCallbackEvent[] {
  return events
    .map((event) => ForensicsCallbackEventSchema.parse(event))
    .sort(
      (left, right) =>
        Date.parse(right.receivedAt) - Date.parse(left.receivedAt),
    );
}

function groupByTask<T extends { taskId?: string }>(items: T[]) {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const taskId = normalizeText(item.taskId);
    if (!taskId) {
      continue;
    }
    const current = grouped.get(taskId) ?? [];
    current.push(item);
    grouped.set(taskId, current);
  }
  return grouped;
}

function deriveTaskTruthfulStatus(
  task: ForensicsSearchTask,
  results: ForensicsResult[],
): ForensicsTruthfulStatus {
  if ((task.errorDetail || task.error) && results.length > 0) {
    return 'partial';
  }
  return task.status;
}

function deriveSearchTruthfulStatus(
  status: ForensicsSearchRecord['status'],
  summary: ForensicsSearchSummary,
): ForensicsTruthfulStatus {
  if (summary.partialTaskCount > 0 || (summary.doneCount > 0 && summary.errorCount > 0)) {
    return 'partial';
  }
  if (summary.runningCount > 0) {
    return 'running';
  }
  if (summary.queuedCount > 0 && summary.doneCount === 0 && summary.errorCount === 0) {
    return 'queued';
  }
  if (summary.doneCount > 0) {
    return 'done';
  }
  if (summary.errorCount > 0) {
    return 'error';
  }
  return status;
}

function buildTaskSummary(
  task: ForensicsSearchTask,
  results: ForensicsResult[],
  evidenceRefs: ForensicsEvidenceMetadata[],
  faceRefs: ForensicsFaceRef[],
  callbacks: ForensicsCallbackEvent[],
  readStatus: ForensicsTruthfulStatus,
): ForensicsTaskSummary {
  const summary: ForensicsTaskSummary = {
    queuedCount: task.status === 'queued' ? 1 : 0,
    runningCount: task.status === 'running' ? 1 : 0,
    doneCount: task.status === 'done' ? 1 : 0,
    errorCount: task.status === 'error' ? 1 : 0,
    partialTaskCount: readStatus === 'partial' ? 1 : 0,
    resultCount: results.length,
    evidenceCount: evidenceRefs.length,
    faceRefCount: faceRefs.length,
    callbackCount: callbacks.length,
    hasPartialSuccess: readStatus === 'partial',
    hasPartialFailure: readStatus === 'partial',
  };
  return ForensicsTaskSummarySchema.parse(summary);
}

function buildSearchSummary(
  tasks: ForensicsSearchTask[],
  results: ForensicsResult[],
  evidenceRefs: ForensicsEvidenceMetadata[],
  faceRefs: ForensicsFaceRef[],
  callbacks: ForensicsCallbackEvent[],
): ForensicsSearchSummary {
  const queuedCount = tasks.filter((task) => task.status === 'queued').length;
  const runningCount = tasks.filter((task) => task.status === 'running').length;
  const doneCount = tasks.filter((task) => task.status === 'done').length;
  const errorCount = tasks.filter((task) => task.status === 'error').length;
  const partialTaskCount = tasks.filter(
    (task) => task.readStatus === 'partial' || (task.status === 'error' && (task.results?.length ?? 0) > 0),
  ).length;
  const hasPartialFailure = partialTaskCount > 0 || (doneCount > 0 && errorCount > 0);
  return ForensicsSearchSummarySchema.parse({
    taskCount: tasks.length,
    queuedCount,
    runningCount,
    doneCount,
    errorCount,
    partialTaskCount,
    resultCount: results.length,
    evidenceCount: evidenceRefs.length,
    faceRefCount: faceRefs.length,
    callbackCount: callbacks.length,
    hasPartialSuccess: hasPartialFailure,
    hasPartialFailure,
  });
}

function buildPublicStatus(
  status: ForensicsSearchRecord['status'],
  truthfulStatus: ForensicsTruthfulStatus,
  summary: ForensicsSearchSummary | ForensicsTaskSummary,
): ForensicsPublicStatus {
  const taskCount =
    'taskCount' in summary && typeof summary.taskCount === 'number'
      ? summary.taskCount
      : undefined;
  return ForensicsPublicStatusSchema.parse({
    status,
    truthfulStatus,
    taskCount,
    resultCount: summary.resultCount,
    evidenceCount: summary.evidenceCount,
    faceRefCount: summary.faceRefCount,
    callbackCount: summary.callbackCount,
    hasPartialSuccess: summary.hasPartialSuccess,
    hasPartialFailure: summary.hasPartialFailure,
    message:
      truthfulStatus === 'partial'
        ? 'Completed with failures'
        : truthfulStatus === 'running'
          ? 'Search is still processing'
          : truthfulStatus === 'error'
            ? 'All tasks failed'
            : undefined,
  });
}

function buildTaskListVisibility(
  tasks: ForensicsSearchTask[],
): ForensicsTaskListVisibility {
  const showQueued = tasks.some((task) => task.status === 'queued');
  const showRunning = tasks.some((task) => task.status === 'running');
  const showDone = tasks.some((task) => task.status === 'done');
  const showError = tasks.some((task) => task.status === 'error');
  const hasActiveTasks = showQueued || showRunning;
  const hasTerminalTasks = showDone || showError;
  const hasPartialTasks = tasks.some((task) => task.readStatus === 'partial');
  return ForensicsTaskListVisibilitySchema.parse({
    mode:
      (hasActiveTasks && hasTerminalTasks) || hasPartialTasks
        ? 'mixed'
        : hasActiveTasks
          ? 'active'
          : hasTerminalTasks
            ? 'terminal'
            : 'all',
    showQueued,
    showRunning,
    showDone,
    showError,
    hasActiveTasks,
    hasTerminalTasks,
    hasPartialState: hasActiveTasks && hasTerminalTasks,
    taskCount: tasks.length,
  });
}

function buildCallbackHistorySummary(
  events: ForensicsCallbackEvent[],
): ForensicsCallbackHistorySummary {
  const items: ForensicsCallbackHistoryItem[] = events.map((event) => {
    const eventEvidence = dedupeEvidenceRefs(collectEvidenceFromEvent(event));
    const eventFaceRefs = dedupeFaceRefs(collectFaceRefsFromEvent(event));
    return {
      eventId: event.eventId,
      taskId:
        normalizeText(event.taskId) ||
        normalizeText(event.opId) ||
        normalizeText(event.job_id) ||
        event.eventId,
      status: event.status,
      receivedAt: event.receivedAt,
      processedAt: event.processedAt,
      processorJobId:
        normalizeText(event.opId) || normalizeText(event.job_id) || undefined,
      resultCount: event.results?.length ?? 0,
      evidenceCount: eventEvidence.length,
      faceRefCount: eventFaceRefs.length,
      callbackClient: event.callbackClient,
      requestId: event.requestSnapshot?.requestId,
      errorMessage:
        normalizeText(event.error) ||
        normalizeText(event.text) ||
        normalizeText(event.taskError?.message),
      taskError: event.taskError,
      rawPayloadSnapshot: event.payloadSnapshot,
    };
  });
  const summary: ForensicsCallbackHistorySummary = {
    total: items.length,
    latestEventId: items[0]?.eventId,
    latestReceivedAt: items[0]?.receivedAt,
    latestStatus: items[0]?.status,
    hasPartialSuccess: items.some(
      (item) => item.resultCount > 0 && item.status !== 'done',
    ),
    hasPartialFailure: items.some(
      (item) => item.status === 'error' || item.outcome === 'rejected',
    ),
    items,
  };
  return ForensicsCallbackHistorySummarySchema.parse(summary);
}

function collectFaceRefsFromPeople(
  people: ForensicsSearchPerson[],
): ForensicsFaceRef[] {
  return people.flatMap((person) => {
    const snapshots = extractPersonFaceReferences(person);
    return snapshots.map((snapshot, index) => ({
      faceRefId:
        normalizeText(snapshot.faceRefId) ||
        normalizeText(snapshot.attachmentId) ||
        `${person.personId}:watchlist-face:${index + 1}`,
      personId: person.personId,
      personName: person.personName,
      faceUrl: normalizeText(snapshot.faceUrl),
      label: normalizeText(snapshot.label) || normalizeText(snapshot.faceLabel),
      source: 'watchlist' as const,
    }));
  });
}

function collectFaceRefsFromResults(results: ForensicsResult[]): ForensicsFaceRef[] {
  return results.flatMap((result) => result.faceRefs ?? []);
}

function collectFaceRefsFromEvents(
  events: ForensicsCallbackEvent[],
): ForensicsFaceRef[] {
  return events.flatMap((event) => [
    ...(event.faceRefs ?? []),
    ...event.results?.flatMap((result) => result.faceRefs ?? []) ?? [],
  ]);
}

function collectEvidenceFromPeople(
  people: ForensicsSearchPerson[],
): ForensicsEvidenceMetadata[] {
  return people.flatMap((person) => {
    const snapshots = extractPersonFaceReferences(person);
    return snapshots
      .map((snapshot, index) => {
        const url = normalizeText(snapshot.faceUrl);
        if (!url) {
          return null;
        }
        return {
          evidenceId:
            normalizeText(snapshot.faceRefId) ||
            normalizeText(snapshot.attachmentId) ||
            `${person.personId}:face:${index + 1}`,
          kind: 'face' as const,
          label: normalizeText(snapshot.label) || normalizeText(snapshot.faceLabel),
          url,
          personId: person.personId,
          faceRefId:
            normalizeText(snapshot.faceRefId) ||
            normalizeText(snapshot.attachmentId),
          snapshotUrl: normalizeText(snapshot.snapshotUrl),
          sourceId: 'watchlist',
        };
      })
      .filter(
        (
          item,
        ): item is ForensicsEvidenceMetadata => Boolean(item && item.evidenceId),
      );
  });
}

function collectEvidenceFromResults(
  results: ForensicsResult[],
): ForensicsEvidenceMetadata[] {
  return results.flatMap((result) => collectEvidenceFromResult(result));
}

function collectEvidenceFromEvents(
  events: ForensicsCallbackEvent[],
): ForensicsEvidenceMetadata[] {
  return events.flatMap((event) => collectEvidenceFromEvent(event));
}

function collectEvidenceFromResult(
  result: ForensicsResult,
): ForensicsEvidenceMetadata[] {
  const refs: ForensicsEvidenceMetadata[] = [...(result.evidenceRefs ?? [])];
  const base = {
    personId: result.personId,
    taskId: result.taskId,
    resultId: result.id,
    capturedAt: normalizeText(result.capturedAt),
    sourceId: normalizeText(result.cameraId),
  };
  if (normalizeText(result.frameUrl)) {
    refs.push({
      evidenceId: `${result.id}:frame`,
      kind: 'frame',
      url: result.frameUrl,
      label: normalizeText(result.cameraName),
      ...base,
    });
  }
  if (normalizeText(result.snippetUrl)) {
    refs.push({
      evidenceId: `${result.id}:snippet`,
      kind: 'snippet',
      url: result.snippetUrl,
      label: normalizeText(result.description),
      ...base,
    });
  }
  if (normalizeText(result.recordingUrl)) {
    refs.push({
      evidenceId: `${result.id}:recording`,
      kind: 'recording',
      url: result.recordingUrl,
      label: normalizeText(result.cameraName),
      ...base,
    });
  }
  return refs;
}

function collectEvidenceFromEvent(
  event: ForensicsCallbackEvent,
): ForensicsEvidenceMetadata[] {
  return [
    ...(event.resultRefs ?? []),
    ...(event.evidenceRefs ?? []),
    ...(event.sourceSnapshot
      ? [
          {
            evidenceId: `${event.eventId}:source-snapshot`,
            kind: 'sourceSnapshot' as const,
            label: event.sourceSnapshot.label ?? 'source snapshot',
            url:
              event.sourceSnapshot.url ??
              event.sourceSnapshot.frameUrl ??
              event.sourceSnapshot.snippetUrl ??
              event.sourceSnapshot.recordingUrl,
            snapshotUrl:
              event.sourceSnapshot.frameUrl ??
              event.sourceSnapshot.snippetUrl ??
              event.sourceSnapshot.recordingUrl ??
              event.sourceSnapshot.url,
            capturedAt: event.sourceSnapshot.capturedAt,
            sourceId: event.eventId,
            cameraId: event.sourceSnapshot.cameraId,
            taskId: event.taskId ?? event.opId ?? event.job_id,
          },
        ]
      : []),
    ...(event.results?.flatMap((result) => collectEvidenceFromResult(result)) ?? []),
  ];
}

function dedupeEvidenceRefs(
  refs: ForensicsEvidenceMetadata[],
): ForensicsEvidenceMetadata[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = [
      ref.evidenceId,
      ref.kind,
      normalizeText(ref.url),
      normalizeText(ref.personId),
      normalizeText(ref.taskId),
      normalizeText(ref.resultId),
    ].join('|');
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
    const key = [
      normalizeText(ref.faceRefId),
      normalizeText(ref.personId),
      normalizeText(ref.faceUrl),
      normalizeText(ref.source),
    ].join('|');
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function deriveSourceSnapshot(
  source: ForensicsSearchSource,
  result?: ForensicsResult,
) {
  return {
    sourceType: source.type,
    recordingId: source.type === 'recording' ? source.recordingId : undefined,
    url: source.type === 'approvedUrl' ? source.url : source.url,
    label: source.label,
    cameraId: result?.cameraId ?? source.cameraId,
    zoneId: result?.zoneId ?? source.zoneId,
    siteId: result?.siteId ?? source.siteId,
    capturedAt: result?.capturedAt,
    frameUrl: result?.frameUrl,
    snippetUrl: result?.snippetUrl,
    recordingUrl: result?.recordingUrl,
    sourceId: result?.cameraId ?? source.cameraId,
  };
}

function extractPersonFaceReferences(
  person: ForensicsSearchPerson,
): FaceReferenceSnapshot[] {
  const candidate = (person as ForensicsSearchPerson & {
    faceReferences?: FaceReferenceSnapshot[];
  }).faceReferences;
  return Array.isArray(candidate) ? candidate : [];
}

function normalizeText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function aggregateSearchStatus(statuses: ForensicsTruthfulStatus[] | string[]) {
  if (!statuses.length) {
    return 'queued' as const;
  }
  if (statuses.every((status) => status === 'queued')) {
    return 'queued' as const;
  }
  if (statuses.some((status) => status === 'queued' || status === 'running')) {
    return 'running' as const;
  }
  if (statuses.some((status) => status === 'done')) {
    return 'done' as const;
  }
  return 'error' as const;
}

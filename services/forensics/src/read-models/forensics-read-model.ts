import {
  derivePublicSearchStatus,
  mapInternalTaskStatusToPublicStatus,
  normalizeInternalTaskStatus,
  deriveSearchAggregateOutcome,
  isFailureInternalTaskStatus,
} from '../orchestrator/forensics-state-machine';
import {
  ForensicsCallbackHistoryItemSchema,
  ForensicsCallbackHistorySummarySchema,
  ForensicsEvidenceMetadataSchema,
  ForensicsFaceRefSchema,
  ForensicsPublicStatusSchema,
  ForensicsResultReadModelSchema,
  ForensicsSearchReadModelSchema,
  ForensicsSearchSummarySchema,
  ForensicsTaskListVisibilitySchema,
  ForensicsTaskReadModelSchema,
  ForensicsTaskSummarySchema,
  ForensicsTruthfulStatusSchema,
  type ForensicsCallbackHistoryItem,
  type ForensicsCallbackHistorySummary,
  type ForensicsEvidenceMetadata,
  type ForensicsFaceRef,
  type ForensicsPublicStatus,
  type ForensicsResult,
  type ForensicsResultReadModel,
  type ForensicsSearchRecord,
  type ForensicsSearchReadModel,
  type ForensicsSearchTask,
  type ForensicsSearchSummary,
  type ForensicsTaskListVisibility,
  type ForensicsTaskReadModel,
  type ForensicsTaskSummary,
  type ForensicsTruthfulStatus,
} from '../services/forensics.types';

export function buildForensicsResultReadModel(
  result: ForensicsResult,
): ForensicsResultReadModel {
  const evidenceRefs = normalizeEvidenceRefs([
    ...(result.evidenceRefs ?? []),
    ...deriveEvidenceRefsFromResult(result),
  ]);
  const faceRefs = normalizeFaceRefs(result.faceRefs ?? []);

  return ForensicsResultReadModelSchema.parse({
    ...result,
    evidenceRefs,
    faceRefs,
    sourceSnapshot:
      result.sourceSnapshot ?? deriveSourceSnapshotFromResult(result),
    readStatus: result.callbackEventId ? 'done' : undefined,
  });
}

export function buildForensicsTaskReadModel(
  task: ForensicsSearchTask,
): ForensicsTaskReadModel {
  const results = (task.results ?? []).map((result) =>
    buildForensicsResultReadModel(result),
  );
  const evidenceRefs = normalizeEvidenceRefs([
    ...(task.evidenceRefs ?? []),
    ...results.flatMap((result) => result.evidenceRefs),
  ]);
  const faceRefs = normalizeFaceRefs([
    ...(task.faceRefs ?? []),
    ...results.flatMap((result) => result.faceRefs),
  ]);
  const callbackHistory = buildForensicsCallbackHistorySummary(
    task.callbackHistory,
    task.taskId,
    task.processorJobId,
  );
  const summary = buildForensicsTaskSummary(task, results, evidenceRefs, faceRefs, callbackHistory);
  const readStatus = deriveTruthfulStatus(task.status, summary);
  const publicStatus = buildForensicsPublicStatus(task.status, readStatus, summary);
  const internalStatus = normalizeInternalTaskStatus(task);

  return ForensicsTaskReadModelSchema.parse({
    ...task,
    internalStatus,
    status: mapInternalTaskStatusToPublicStatus(internalStatus),
    results,
    evidenceRefs,
    faceRefs,
    callbackHistory,
    summary,
    readStatus,
    publicStatus,
    sourceSnapshot:
      task.sourceSnapshot ?? deriveSourceSnapshotFromTask(task, results),
  });
}

export function buildForensicsSearchReadModel(
  record: ForensicsSearchRecord,
): ForensicsSearchReadModel {
  const tasks = record.tasks.map((task) => buildForensicsTaskReadModel(task));
  const results = (record.results ?? []).map((result) =>
    buildForensicsResultReadModel(result),
  );
  const callbackHistory =
    record.callbackHistory ??
    buildForensicsCallbackHistorySummary(
      collectCallbackHistoryItems(tasks),
      record.id,
    );
  const evidenceRefs = normalizeEvidenceRefs([
    ...(record.evidenceRefs ?? []),
    ...tasks.flatMap((task) => task.evidenceRefs),
    ...results.flatMap((result) => result.evidenceRefs),
  ]);
  const faceRefs = normalizeFaceRefs([
    ...(record.faceRefs ?? []),
    ...tasks.flatMap((task) => task.faceRefs),
    ...results.flatMap((result) => result.faceRefs),
  ]);
  const summary = buildForensicsSearchSummary(record, tasks, results, evidenceRefs, faceRefs, callbackHistory);
  const publicStatusValue = derivePublicSearchStatus(tasks);
  const readStatus = deriveTruthfulStatus(publicStatusValue, summary);
  const publicStatus = buildForensicsPublicStatus(publicStatusValue, readStatus, summary);
  const taskListVisibility = buildForensicsTaskListVisibility(summary);

  return ForensicsSearchReadModelSchema.parse({
    ...record,
    status: publicStatusValue,
    aggregateOutcome: summary.aggregateOutcome,
    tasks,
    results,
    summary,
    readStatus,
    publicStatus,
    taskListVisibility,
    callbackHistory,
    evidenceRefs,
    faceRefs,
  });
}

export function buildForensicsCallbackHistorySummary(
  history: ForensicsCallbackHistorySummary | ForensicsCallbackHistoryItem[] | undefined,
  fallbackId?: string,
  fallbackJobId?: string,
): ForensicsCallbackHistorySummary {
  if (history && !Array.isArray(history)) {
    return ForensicsCallbackHistorySummarySchema.parse(history);
  }

  const items = (history ?? []).map((item) =>
    ForensicsCallbackHistoryItemSchema.parse({
      ...item,
      taskId: item.taskId || fallbackId || item.eventId,
      processorJobId: item.processorJobId ?? fallbackJobId,
    }),
  );

  const latest = items[items.length - 1];
  const hasPartialSuccess = items.some(
    (item) => item.resultCount > 0 && item.status !== 'done',
  );
  const hasPartialFailure = items.some(
    (item) => item.status === 'error' || item.outcome === 'rejected',
  );

  return ForensicsCallbackHistorySummarySchema.parse({
    total: items.length,
    latestEventId: latest?.eventId,
    latestReceivedAt: latest?.receivedAt,
    latestStatus: latest?.status,
    hasPartialSuccess,
    hasPartialFailure,
    items,
  });
}

function buildForensicsTaskSummary(
  task: ForensicsSearchTask,
  results: ForensicsResultReadModel[],
  evidenceRefs: ForensicsEvidenceMetadata[],
  faceRefs: ForensicsFaceRef[],
  callbackHistory: ForensicsCallbackHistorySummary,
): ForensicsTaskSummary {
  const internalStatus = normalizeInternalTaskStatus(task);
  const resultCount = results.length;
  const evidenceCount = evidenceRefs.length;
  const faceRefCount = faceRefs.length;
  const callbackCount = callbackHistory.total;
  const hasFailure = isFailureInternalTaskStatus(internalStatus);
  const hasPartialSuccess = resultCount > 0 && hasFailure;
  const hasPartialFailure = hasFailure && resultCount > 0;
  const publicStatus = mapInternalTaskStatusToPublicStatus(internalStatus);

  return ForensicsTaskSummarySchema.parse({
    taskCount: 1,
    queuedCount: publicStatus === 'queued' ? 1 : 0,
    runningCount: publicStatus === 'running' ? 1 : 0,
    doneCount: publicStatus === 'done' ? 1 : 0,
    errorCount: publicStatus === 'error' ? 1 : 0,
    partialTaskCount: hasPartialSuccess || hasPartialFailure ? 1 : 0,
    resultCount,
    evidenceCount,
    faceRefCount,
    callbackCount,
    hasPartialSuccess,
    hasPartialFailure,
  });
}

function buildForensicsSearchSummary(
  record: ForensicsSearchRecord,
  tasks: ForensicsTaskReadModel[],
  results: ForensicsResultReadModel[],
  evidenceRefs: ForensicsEvidenceMetadata[],
  faceRefs: ForensicsFaceRef[],
  callbackHistory: ForensicsCallbackHistorySummary,
): ForensicsSearchSummary {
  const aggregateOutcome = deriveSearchAggregateOutcome(tasks);
  const doneCount = tasks.filter((task) => task.status === 'done').length;
  const errorCount = tasks.filter((task) => task.status === 'error').length;
  const queuedCount = tasks.filter((task) => task.status === 'queued').length;
  const runningCount = tasks.filter((task) => task.status === 'running').length;
  const partialTaskCount = tasks.filter(
    (task) => task.readStatus === 'partial',
  ).length;
  const hasActive = queuedCount > 0 || runningCount > 0;
  const hasFailures = errorCount > 0;
  const hasSuccesses = doneCount > 0;
  const hasPartialSuccess =
    partialTaskCount > 0 ||
    (results.length > 0 && (hasFailures || hasActive));
  const hasPartialFailure =
    partialTaskCount > 0 || (hasFailures && (hasSuccesses || results.length > 0));

  return ForensicsSearchSummarySchema.parse({
    taskCount: tasks.length,
    queuedCount,
    runningCount,
    doneCount,
    errorCount,
    partialTaskCount,
    aggregateOutcome,
    resultCount: results.length,
    evidenceCount: evidenceRefs.length,
    faceRefCount: faceRefs.length,
    callbackCount: callbackHistory.total,
    hasPartialSuccess,
    hasPartialFailure,
  });
}

function buildForensicsPublicStatus(
  status: ForensicsSearchRecord['status'] | ForensicsSearchTask['status'],
  truthfulStatus: ForensicsTruthfulStatus,
  summary: ForensicsSearchSummary | ForensicsTaskSummary,
): ForensicsPublicStatus {
  return ForensicsPublicStatusSchema.parse({
    status,
    truthfulStatus,
    aggregateOutcome:
      'aggregateOutcome' in summary ? summary.aggregateOutcome : undefined,
    taskCount: summary.taskCount,
    resultCount: summary.resultCount,
    evidenceCount: summary.evidenceCount,
    faceRefCount: summary.faceRefCount,
    callbackCount: summary.callbackCount,
    hasPartialSuccess: summary.hasPartialSuccess,
    hasPartialFailure: summary.hasPartialFailure,
    message: summary.hasPartialFailure && truthfulStatus !== 'done'
      ? 'partial results available'
      : undefined,
  });
}

function buildForensicsTaskListVisibility(
  summary: ForensicsSearchSummary,
): ForensicsTaskListVisibility {
  const hasActiveTasks = summary.queuedCount > 0 || summary.runningCount > 0;
  const hasTerminalTasks = summary.doneCount > 0 || summary.errorCount > 0;
  const hasMixedTerminalState =
    summary.doneCount > 0 && summary.errorCount > 0;
  const mode = !hasActiveTasks
    ? hasMixedTerminalState || (summary.partialTaskCount ?? 0) > 0
      ? 'mixed'
      : 'terminal'
    : !hasTerminalTasks
      ? 'active'
      : hasMixedTerminalState ||
          (summary.partialTaskCount && summary.partialTaskCount > 0)
        ? 'mixed'
        : 'all';

  return ForensicsTaskListVisibilitySchema.parse({
    mode,
    showQueued: summary.queuedCount > 0,
    showRunning: summary.runningCount > 0,
    showDone: summary.doneCount > 0,
    showError: summary.errorCount > 0,
    hasActiveTasks,
    hasTerminalTasks,
    hasPartialState: Boolean(summary.partialTaskCount && summary.partialTaskCount > 0),
    taskCount: summary.taskCount,
  });
}

function deriveTruthfulStatus(
  status: ForensicsSearchRecord['status'] | ForensicsSearchTask['status'],
  summary: ForensicsSearchSummary | ForensicsTaskSummary,
): ForensicsTruthfulStatus {
  if (summary.hasPartialSuccess || summary.hasPartialFailure) {
    return 'partial';
  }
  return ForensicsTruthfulStatusSchema.parse(status);
}

function collectCallbackHistoryItems(tasks: ForensicsTaskReadModel[]) {
  return tasks.flatMap((task) => task.callbackHistory.items);
}

function deriveEvidenceRefsFromResult(
  result: ForensicsResult,
): ForensicsEvidenceMetadata[] {
  const refs: ForensicsEvidenceMetadata[] = [];
  if (result.frameUrl) {
    refs.push({
      evidenceId: `${result.id}:frame`,
      kind: 'frame',
      url: result.frameUrl,
      label: result.personName ? `${result.personName} frame` : 'frame',
      capturedAt: result.capturedAt,
      taskId: result.taskId,
      resultId: result.id,
      personId: result.personId,
      subjectRef: result.subjectRef,
      sourceId: result.callbackEventId,
    });
  }
  if (result.snippetUrl) {
    refs.push({
      evidenceId: `${result.id}:snippet`,
      kind: 'snippet',
      url: result.snippetUrl,
      label: result.personName ? `${result.personName} snippet` : 'snippet',
      capturedAt: result.capturedAt,
      taskId: result.taskId,
      resultId: result.id,
      personId: result.personId,
      subjectRef: result.subjectRef,
      sourceId: result.callbackEventId,
    });
  }
  if (result.recordingUrl) {
    refs.push({
      evidenceId: `${result.id}:recording`,
      kind: 'recording',
      url: result.recordingUrl,
      label: result.personName ? `${result.personName} recording` : 'recording',
      capturedAt: result.capturedAt,
      taskId: result.taskId,
      resultId: result.id,
      personId: result.personId,
      subjectRef: result.subjectRef,
      sourceId: result.callbackEventId,
    });
  }
  return refs;
}

function deriveSourceSnapshotFromResult(
  result: ForensicsResult,
): ForensicsResult['sourceSnapshot'] {
  const sourceUrl = result.recordingUrl ?? result.frameUrl ?? result.snippetUrl;
  if (!sourceUrl && !result.cameraId && !result.siteId && !result.zoneId) {
    return undefined;
  }
  return {
    sourceType: result.recordingUrl ? 'recording' : 'approvedUrl',
    recordingId: result.taskId,
    url: sourceUrl,
    label: result.cameraName,
    cameraId: result.cameraId,
    zoneId: result.zoneId,
    siteId: result.siteId,
    capturedAt: result.capturedAt,
    frameUrl: result.frameUrl,
    snippetUrl: result.snippetUrl,
    recordingUrl: result.recordingUrl,
    sourceId: result.callbackEventId,
  };
}

function deriveSourceSnapshotFromTask(
  task: ForensicsSearchTask,
  results: ForensicsResultReadModel[],
): ForensicsSearchTask['sourceSnapshot'] {
  const first = results[0]?.sourceSnapshot;
  if (first) {
    return first;
  }
  if (!task.results?.length) {
    return undefined;
  }
  return deriveSourceSnapshotFromResult(task.results[0]);
}

function normalizeEvidenceRefs(
  refs: ForensicsEvidenceMetadata[],
): ForensicsEvidenceMetadata[] {
  const seen = new Set<string>();
  return refs
    .map((ref) => ForensicsEvidenceMetadataSchema.parse(ref))
    .filter((ref) => {
      const key = `${ref.kind}:${ref.evidenceId}:${ref.url ?? ref.snapshotUrl ?? ''}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

function normalizeFaceRefs(refs: ForensicsFaceRef[]): ForensicsFaceRef[] {
  const seen = new Set<string>();
  return refs
    .map((ref) => ForensicsFaceRefSchema.parse(ref))
    .filter((ref) => {
      const key = `${ref.personId}:${ref.faceRefId ?? ref.faceUrl ?? ref.embeddingId ?? ''}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

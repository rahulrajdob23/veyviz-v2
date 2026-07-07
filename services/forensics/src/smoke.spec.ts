import {
  aggregateForensicsStatus,
  flattenForensicsResults,
} from './services/forensics.store';
import {
  normalizeForensicsCallbackEvent,
  normalizeForensicsCallbackResults,
} from './callbacks/forensics-callback-event';
import { buildForensicsSearchReadModel } from './read-models/forensics-read-model';

describe('forensics smoke', () => {
  it('aggregates task status', () => {
    expect(aggregateForensicsStatus(['queued', 'queued'])).toBe('queued');
    expect(aggregateForensicsStatus(['running', 'done'])).toBe('running');
    expect(aggregateForensicsStatus(['done', 'error'])).toBe('done');
  });

  it('flattens unique results', () => {
    expect(
      flattenForensicsResults([
        { results: [{ id: 'r1', personId: 'p1', personName: 'P1' }] },
        { results: [{ id: 'r1', personId: 'p1', personName: 'P1' }] },
      ]),
    ).toHaveLength(1);
  });

  it('builds a truthful partial read model from callback output', () => {
    const callbackEvent = normalizeForensicsCallbackEvent({
      searchId: 'search-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Person 1',
      callback: {
        searchId: 'search-1',
        taskId: 'task-1',
        status: 'done',
        results: [
          {
            personId: 'person-1',
            personName: 'Person 1',
            frameUrl: 'https://allowed.example.com/frame.jpg',
          },
        ],
      },
    });
    expect(callbackEvent.dedupeKey).toBeDefined();
    const normalizedResults = normalizeForensicsCallbackResults(
      {
        taskId: 'task-1',
        personId: 'person-1',
        personName: 'Person 1',
      },
      callbackEvent.results,
      undefined,
      callbackEvent.eventId,
    );

    const readModel = buildForensicsSearchReadModel({
      id: 'search-1',
      tenantId: 'tenant-a',
      status: 'done',
      createdAt: '2026-04-18T00:00:00.000Z',
      updatedAt: '2026-04-18T00:05:00.000Z',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      people: [
        {
          personId: 'person-1',
          personName: 'Person 1',
          faceUrl: 'https://allowed.example.com/face.jpg',
        },
      ],
      tasks: [
        {
          taskId: 'task-1',
          personId: 'person-1',
          personName: 'Person 1',
          status: 'done',
          submittedAt: '2026-04-18T00:00:00.000Z',
          updatedAt: '2026-04-18T00:01:00.000Z',
          completedAt: '2026-04-18T00:02:00.000Z',
          results: normalizedResults,
          callbackHistory: {
            total: 1,
            latestEventId: callbackEvent.eventId,
            latestReceivedAt: callbackEvent.receivedAt,
            latestStatus: callbackEvent.status,
            hasPartialSuccess: false,
            hasPartialFailure: false,
            items: [
              {
                eventId: callbackEvent.eventId,
                taskId: 'task-1',
                status: callbackEvent.status,
                receivedAt: callbackEvent.receivedAt,
                resultCount: callbackEvent.results?.length ?? 0,
                evidenceCount: callbackEvent.evidenceRefs?.length ?? 0,
                faceRefCount: callbackEvent.faceRefs?.length ?? 0,
              },
            ],
          },
        },
      ],
      results: normalizedResults,
      errors: [],
    });

    expect(callbackEvent.evidenceRefs).toHaveLength(1);
    expect(readModel.publicStatus.truthfulStatus).toBe('done');
    expect(readModel.tasks[0]?.summary.resultCount).toBe(1);
  });
});

import {
  ForensicsSearchRecordSchema,
  type ForensicsSearchRecord,
} from '../services/forensics.types';
import {
  buildForensicsSearchReadModel,
  buildForensicsTaskReadModel,
} from './forensics-read-model';

describe('forensics read-model helpers', () => {
  it('builds a truthful partial search read model from mixed task states', () => {
    const record: ForensicsSearchRecord = ForensicsSearchRecordSchema.parse({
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
          faceUrl: 'https://allowed.example.com/face-1.jpg',
        },
        {
          personId: 'person-2',
          personName: 'Person 2',
          faceUrl: 'https://allowed.example.com/face-2.jpg',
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
          results: [
            {
              id: 'result-1',
              personId: 'person-1',
              personName: 'Person 1',
              frameUrl: 'https://allowed.example.com/frame-1.jpg',
              snippetUrl: 'https://allowed.example.com/snippet-1.jpg',
              recordingUrl: 'https://allowed.example.com/recording-1.mp4',
            },
          ],
          callbackHistory: {
            total: 1,
            latestEventId: 'event-1',
            latestReceivedAt: '2026-04-18T00:01:00.000Z',
            latestStatus: 'done',
            hasPartialSuccess: false,
            hasPartialFailure: false,
            items: [
              {
                eventId: 'event-1',
                taskId: 'task-1',
                status: 'done',
                receivedAt: '2026-04-18T00:01:00.000Z',
                resultCount: 1,
                evidenceCount: 3,
                faceRefCount: 0,
                requestId: 'req-1',
              },
            ],
          },
        },
        {
          taskId: 'task-2',
          personId: 'person-2',
          personName: 'Person 2',
          status: 'error',
          submittedAt: '2026-04-18T00:00:00.000Z',
          updatedAt: '2026-04-18T00:03:00.000Z',
          completedAt: '2026-04-18T00:04:00.000Z',
          error: 'processor failed',
          errorDetail: {
            message: 'processor failed',
            source: 'processor',
            category: 'processor',
            taskId: 'task-2',
            searchId: 'search-1',
          },
          results: [
            {
              id: 'result-2',
              personId: 'person-2',
              personName: 'Person 2',
              frameUrl: 'https://allowed.example.com/frame-2.jpg',
            },
          ],
          callbackHistory: {
            total: 1,
            latestEventId: 'event-2',
            latestReceivedAt: '2026-04-18T00:03:00.000Z',
            latestStatus: 'error',
            hasPartialSuccess: true,
            hasPartialFailure: true,
            items: [
              {
                eventId: 'event-2',
                taskId: 'task-2',
                status: 'error',
                receivedAt: '2026-04-18T00:03:00.000Z',
                resultCount: 1,
                evidenceCount: 1,
                faceRefCount: 0,
                errorMessage: 'processor failed',
                requestId: 'req-2',
              },
            ],
          },
        },
      ],
      results: [
        {
          id: 'result-1',
          personId: 'person-1',
          personName: 'Person 1',
          frameUrl: 'https://allowed.example.com/frame-1.jpg',
          snippetUrl: 'https://allowed.example.com/snippet-1.jpg',
          recordingUrl: 'https://allowed.example.com/recording-1.mp4',
        },
        {
          id: 'result-2',
          personId: 'person-2',
          personName: 'Person 2',
          frameUrl: 'https://allowed.example.com/frame-2.jpg',
        },
      ],
      errors: [
        {
          personId: 'person-2',
          taskId: 'task-2',
          message: 'processor failed',
          errorDetail: {
            message: 'processor failed',
            source: 'processor',
            category: 'processor',
            taskId: 'task-2',
            searchId: 'search-1',
          },
        },
      ],
    });

    const readModel = buildForensicsSearchReadModel(record);
    const task = buildForensicsTaskReadModel(record.tasks[1]!);

    expect(readModel.summary.taskCount).toBe(2);
    expect(readModel.summary.doneCount).toBe(1);
    expect(readModel.summary.errorCount).toBe(1);
    expect(readModel.summary.resultCount).toBe(2);
    expect(readModel.publicStatus.truthfulStatus).toBe('partial');
    expect(readModel.taskListVisibility.mode).toBe('mixed');
    expect(readModel.callbackHistory.total).toBe(2);
    expect(readModel.evidenceRefs.length).toBeGreaterThanOrEqual(4);
    expect(readModel.results[0]?.evidenceRefs[0]?.kind).toBe('frame');
    expect(readModel.tasks[1]?.publicStatus.truthfulStatus).toBe('partial');
    expect(task.publicStatus.truthfulStatus).toBe('partial');
    expect(task.callbackHistory.items[0]?.errorMessage).toBe('processor failed');
  });

  it('keeps fully failed searches out of the partial bucket', () => {
    const record: ForensicsSearchRecord = ForensicsSearchRecordSchema.parse({
      id: 'search-failed',
      tenantId: 'tenant-a',
      status: 'error',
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
          faceUrl: 'https://allowed.example.com/face-1.jpg',
        },
      ],
      tasks: [
        {
          taskId: 'task-failed',
          personId: 'person-1',
          personName: 'Person 1',
          status: 'error',
          internalStatus: 'failed',
          acceptedAt: '2026-04-18T00:00:00.000Z',
          submittedAt: '2026-04-18T00:00:00.000Z',
          updatedAt: '2026-04-18T00:04:00.000Z',
          completedAt: '2026-04-18T00:04:00.000Z',
          error: 'processor failed',
          results: [],
        },
      ],
      results: [],
      errors: [
        {
          personId: 'person-1',
          taskId: 'task-failed',
          message: 'processor failed',
        },
      ],
    });

    const readModel = buildForensicsSearchReadModel(record);

    expect(readModel.summary.aggregateOutcome).toBe('failed');
    expect(readModel.publicStatus.status).toBe('error');
    expect(readModel.publicStatus.truthfulStatus).toBe('error');
  });
});

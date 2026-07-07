import {
  buildForensicsCallbackHistoryItem,
  normalizeForensicsCallbackEvent,
  normalizeForensicsCallbackResults,
} from './forensics-callback-event';

describe('forensics callback event helpers', () => {
  it('normalizes durable callback events with audit metadata and evidence refs', () => {
    const event = normalizeForensicsCallbackEvent({
      searchId: 'search-1',
      taskId: 'task-1',
      personId: 'person-1',
      personName: 'Person 1',
      callbackClient: {
        serviceName: 'processor',
        principalType: 'client',
        requestId: 'req-1',
      },
      rawPayloadSnapshot: { kind: 'callback' },
      callback: {
        searchId: 'search-1',
        taskId: 'task-1',
        status: 'done',
        results: [
          {
            personId: 'person-1',
            personName: 'Person 1',
            frameUrl: 'https://allowed.example.com/frame.jpg',
            snippetUrl: 'https://allowed.example.com/snippet.jpg',
            recordingUrl: 'https://allowed.example.com/recording.mp4',
            description: 'match',
          },
        ],
      },
    });

    expect(event.eventId).toBeDefined();
    expect(event.dedupeKey).toBeDefined();
    expect(event.dedupeKey).toMatch(/^[a-f0-9]{64}$/i);
    expect(event.payloadSnapshot).toEqual({ kind: 'callback' });
    expect(event.callbackClient?.requestId).toBe('req-1');
    expect(event.results).toHaveLength(1);
    expect(event.results?.[0]?.frameUrl).toBe(
      'https://allowed.example.com/frame.jpg',
    );
    expect(event.evidenceRefs).toHaveLength(3);

    const history = buildForensicsCallbackHistoryItem(event);
    expect(history.resultCount).toBe(1);
    expect(history.evidenceCount).toBe(3);
    expect(history.callbackClient?.serviceName).toBe('processor');
  });

  it('keeps text fallbacks audit-friendly when callback results are missing', () => {
    const results = normalizeForensicsCallbackResults(
      {
        taskId: 'task-2',
        personId: 'person-2',
        personName: 'Person 2',
        sourceSnapshot: {
          sourceType: 'approvedUrl',
          url: 'https://allowed.example.com/source.mp4',
          label: 'source',
        },
      },
      undefined,
      'fallback text',
      'event-2',
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.description).toBe('fallback text');
    expect(results[0]?.sourceSnapshot?.sourceType).toBe('approvedUrl');
    expect(results[0]?.evidenceRefs?.[0]?.kind).toBe('sourceSnapshot');
  });
});

import { normalizeLnprObservationsResponse } from './lnpr';

describe('recognition observations', () => {
  const event = {
    id: '0123456789abcdef01234567', cameraId: 'camera-1', agentId: 'agent-1',
    plateText: 'ABC123', confidence: 0.9, direction: 'unknown', ts: '2026-11-28T10:00:00Z',
  };

  it('keeps unknown direction and only exposes a stored snapshot', () => {
    const result = normalizeLnprObservationsResponse({
      data: [
        { ...event, snapshotMedia: { state: 'available', reason: 'stored_object' } },
        { ...event, id: '1123456789abcdef01234567', snapshotMedia: { state: 'unavailable', reason: 'not_stored' } },
      ],
      meta: { page: 1, limit: 20, total: 2 },
    });
    expect(result.data.map(({ direction, snapshotAvailable }) => ({ direction, snapshotAvailable }))).toEqual([
      { direction: 'unknown', snapshotAvailable: true },
      { direction: 'unknown', snapshotAvailable: false },
    ]);
  });

  it('does not invent recognition identifiers or timestamps', () => {
    const result = normalizeLnprObservationsResponse({ data: [
      { ...event, id: undefined }, { ...event, ts: 'invalid' },
    ] });
    expect(result.data).toEqual([]);
  });

  it('retains owner-supplied legacy event IDs', () => {
    const result = normalizeLnprObservationsResponse({ data: [{ ...event, id: 'legacy-event:42' }] });
    expect(result.data[0].id).toBe('legacy-event:42');
  });

  it('keeps an unmatched outbound read distinct from a confirmed vehicle exit', () => {
    const result = normalizeLnprObservationsResponse({ data: [
      { ...event, direction: 'outbound', visitOutcome: 'unmatched_exit', visitId: 'private-visit' },
      { ...event, id: 'closed-read', direction: 'outbound', visitOutcome: 'closed' },
      { ...event, id: 'invalid-outcome', visitOutcome: 'unexpected' },
    ] });
    expect(result.data[0]).toMatchObject({ direction: 'outbound', visitReviewReason: 'unmatched' });
    expect(result.data[0]).not.toHaveProperty('visitId');
    expect(result.data[1]).not.toHaveProperty('visitReviewReason');
    expect(result.data[2]).not.toHaveProperty('visitReviewReason');
  });

  it('shows an observation with an unsafe media path but never requests its snapshot', () => {
    const result = normalizeLnprObservationsResponse({ data: [{ ...event, id: '../snapshot',
      snapshotMedia: { state: 'available', reason: 'stored_object' } }] });
    expect(result.data[0]).toMatchObject({ id: '../snapshot', snapshotAvailable: false });
  });
});

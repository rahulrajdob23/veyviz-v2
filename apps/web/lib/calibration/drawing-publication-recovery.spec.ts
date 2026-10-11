import { retryUncertainDrawingPublication } from './drawing-publication-recovery';

describe('explicit uncertain Drawing publication recovery', () => {
  it('does nothing without a pending request', async () => {
    const publish = jest.fn();
    const clear = jest.fn();
    expect(await retryUncertainDrawingPublication(null, publish, clear)).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
  it('retains the identity after an uncertain failure and retries exactly that request', async () => {
    const pending = { publishRequestId: 'original-request', expectedDraftUpdatedAt: 'original-revision' };
    const publish = jest.fn().mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce({ data: { calibrationVersion: 7 } });
    const clear = jest.fn();
    await expect(retryUncertainDrawingPublication(pending, publish, clear)).rejects.toThrow('connection lost');
    expect(clear).not.toHaveBeenCalled();
    expect(await retryUncertainDrawingPublication(pending, publish, clear)).toEqual({ data: { calibrationVersion: 7 } });
    expect(publish.mock.calls).toEqual([[pending], [pending]]);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

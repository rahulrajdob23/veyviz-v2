import type { CameraCalibrationModel } from '@veyviz/shared';
import { prepareDrawingPublicationDraft, retryUncertainDrawingPublication } from './drawing-publication-recovery';

describe('preparing the reviewed Drawing draft', () => {
  const draft: CameraCalibrationModel = {
    id: 'draft-1',
    schemaVersion: '1',
    status: 'draft',
    tenantId: 'tenant-a',
    siteId: 'site-a',
    registryId: 'registry-a',
    cameraId: 'camera-a',
    agentId: 'agent-a',
    audit: { createdAt: '2026-11-29T09:00:00.000Z', updatedAt: '2026-11-29T10:00:00.000Z' },
    frame: { streamVariant: 'hd_ai', width: 1920, height: 1080, rotationDegrees: 0, mirrored: false },
    entranceLines: [], perimeterPolygons: [], ignoreRegions: [], validationErrors: [],
  };

  it('resaves the exact reviewed configuration only when that revision has already been published', async () => {
    const fresh = { ...draft, audit: { ...draft.audit, updatedAt: '2026-11-29T10:01:00.000Z' } };
    const save = jest.fn().mockResolvedValue(fresh);
    expect(await prepareDrawingPublicationDraft(draft, false, draft.audit.updatedAt, undefined, save)).toBe(fresh);
    expect(save).toHaveBeenCalledWith({ schemaVersion: '1', frame: draft.frame, entranceLines: [], perimeterPolygons: [],
      ignoreRegions: [], validationErrors: [], expectedDraftUpdatedAt: draft.audit.updatedAt });
  });

  it('keeps a clean unconsumed draft and an exactly recovered revision without saving', async () => {
    const save = jest.fn();
    expect(await prepareDrawingPublicationDraft(draft, false, undefined, undefined, save)).toBe(draft);
    expect(await prepareDrawingPublicationDraft(draft, false, draft.audit.updatedAt, draft.audit.updatedAt, save)).toBe(draft);
    expect(save).not.toHaveBeenCalled();
  });

  it('uses the edited input path and stops when its save is refused', async () => {
    const save = jest.fn().mockResolvedValue(null);
    expect(await prepareDrawingPublicationDraft(draft, true, draft.audit.updatedAt, draft.audit.updatedAt, save)).toBeNull();
    expect(save).toHaveBeenCalledWith();
  });
});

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

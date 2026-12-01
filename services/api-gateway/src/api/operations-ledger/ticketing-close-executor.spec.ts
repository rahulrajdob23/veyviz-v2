import { readTicketRecordingLink } from './ticketing-close-executor';

const scope = { tenantId: 'tenant', siteId: 'site', registryId: 'camera', incidentId: 'incident' };
const recording = { id: 'recording', tenantId: 'tenant', siteId: 'site', cameraId: 'camera',
  tStart: 10, tEnd: 20, hasMedia: true };

function owners(data = [recording], hasNextPage = false) {
  return {
    recordings: { list: jest.fn().mockResolvedValue({ data, meta: { hasNextPage } }) },
    media: { streamRecordingClip: jest.fn().mockResolvedValue({
      statusCode: 200, contentType: 'video/mp4', contentLength: 128, stream: { destroy: jest.fn() },
    }) },
  };
}

it('returns one scoped recording only after an authenticated owner media probe', async () => {
  const deps = owners();
  await expect(readTicketRecordingLink(scope, 10, deps)).resolves.toEqual({ id: 'recording', from: 10, to: 20 });
  expect(deps.recordings.list).toHaveBeenCalledWith(
    { siteId: 'site', cameraId: 'camera', from: 10, to: 10, page: 1, limit: 3 }, 'tenant', undefined, undefined,
  );
  expect(deps.media.streamRecordingClip).toHaveBeenCalledWith(expect.objectContaining({
    recordingId: 'recording', tenantId: 'tenant', headOnly: true,
  }));
});

it.each([
  [{ ...recording, tenantId: 'other' }],
  [{ ...recording, siteId: 'other' }],
  [{ ...recording, cameraId: 'other' }],
  [{ ...recording, tEnd: 15 }],
  [recording, { ...recording, id: 'other' }],
].map(data => ({ data })))('refuses absent, out-of-scope, or ambiguous recording at the alert time', async ({ data }) => {
  const deps = owners(data);
  await expect(readTicketRecordingLink(scope, 15, deps)).resolves.toBeNull();
  expect(deps.media.streamRecordingClip).not.toHaveBeenCalled();
});

it('refuses an incomplete catalog page and unavailable bytes', async () => {
  await expect(readTicketRecordingLink(scope, 15, owners([recording], true))).resolves.toBeNull();
  const deps = owners();
  deps.media.streamRecordingClip.mockRejectedValueOnce(new Error('recording unavailable'));
  await expect(readTicketRecordingLink(scope, 15, deps)).resolves.toBeNull();
});

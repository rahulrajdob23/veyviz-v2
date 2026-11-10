import { photoTransportMd5, readPhotoSubject, uploadPhotoSubject } from './forensics-photo-upload';

describe('photo upload transport', () => {
  const originalFetch = global.fetch;
  const originalRandomUuid = Object.getOwnPropertyDescriptor(global.crypto, 'randomUUID');
  afterEach(() => {
    global.fetch = originalFetch;
    if (originalRandomUuid) Object.defineProperty(global.crypto, 'randomUUID', originalRandomUuid);
    else delete (global.crypto as { randomUUID?: unknown }).randomUUID;
    jest.restoreAllMocks();
  });
  it('hashes the actual binary bytes, including non-ASCII bytes', () => {
    expect(photoTransportMd5(new Uint8Array([0, 128, 255, 65]).buffer)).toBe('jwcFuDXVZk0BHbHsyugCAQ==');
  });

  it('rejects an oversized file before any network call', async () => {
    const fetchMock = jest.fn(); global.fetch = fetchMock;
    const file = { type: 'image/png', size: 25 * 1024 * 1024 + 1 } as File;
    await expect(uploadPhotoSubject({ file, recordingId: 'recording', authorizationRef: 'ref',
      signal: new AbortController().signal, onReserved: jest.fn() })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not restore a cached subject for another recording', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ subjectRef: 'subject-1', recordingId: 'other', state: 'ready' }) });
    await expect(readPhotoSubject('subject-1', 'recording', new AbortController().signal)).rejects.toThrow('unavailable');
  });

  it('does not reserve a subject after the recording scope has been aborted', async () => {
    const fetchMock = jest.fn(); global.fetch = fetchMock;
    const controller = new AbortController(); controller.abort();
    const file = { type: 'image/png', size: 1, arrayBuffer: async () => new Uint8Array([128]).buffer } as File;
    await expect(uploadPhotoSubject({ file, recordingId: 'recording', authorizationRef: 'ref',
      signal: controller.signal, onReserved: jest.fn() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the grant for binary upload and then completes the same subject', async () => {
    const bytes = new Uint8Array([0, 128, 255, 65]).buffer as ArrayBuffer;
    const file = { type: 'image/png', size: 4, arrayBuffer: async () => bytes } as File;
    const reserved = jest.fn();
    Object.defineProperty(global.crypto, 'randomUUID', { configurable: true, value: () => 'd273fa59-ddbd-4b80-9d6a-54b3ff1f0c65' });
    const fetchMock = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
      subjectRef: 'subject-1', state: 'issued', method: 'PUT', uploadUrl: 'https://storage.example/upload',
      expiresAt: Date.now() + 60000, headers: { 'Content-Type': 'image/png', 'Content-Length': '4',
        'Content-MD5': 'jwcFuDXVZk0BHbHsyugCAQ==' },
    }) } as Response).mockResolvedValueOnce({ ok: true } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ subjectRef: 'subject-1', state: 'ready' }) } as Response);
    global.fetch = fetchMock;
    await expect(uploadPhotoSubject({ file, recordingId: 'recording', authorizationRef: 'ref',
      signal: new AbortController().signal, onReserved: reserved })).resolves.toBe('subject-1');
    expect(reserved).toHaveBeenCalledWith('subject-1');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'PUT', body: file, credentials: 'omit',
      headers: { 'content-type': 'image/png', 'content-md5': 'jwcFuDXVZk0BHbHsyugCAQ==' } });
    expect(fetchMock.mock.calls[2][0]).toBe('/web-api/forensics/photo-subjects/subject-1/complete');
  });

  it('retains the subject for explicit revocation and rejects a mismatched signed length', async () => {
    Object.defineProperty(global.crypto, 'randomUUID', { configurable: true, value: () => 'd273fa59-ddbd-4b80-9d6a-54b3ff1f0c65' });
    const file = { type: 'image/png', size: 4, arrayBuffer: async () => new Uint8Array([0, 128, 255, 65]).buffer } as File;
    const reserved = jest.fn();
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({
      subjectRef: 'subject-1', state: 'issued', method: 'PUT', uploadUrl: 'https://storage.example/upload',
      expiresAt: Date.now() + 60000, headers: { 'Content-Type': 'image/png', 'Content-Length': '5',
        'Content-MD5': 'jwcFuDXVZk0BHbHsyugCAQ==' },
    }) });
    global.fetch = fetchMock;
    await expect(uploadPhotoSubject({ file, recordingId: 'recording', authorizationRef: 'ref',
      signal: new AbortController().signal, onReserved: reserved })).rejects.toThrow('Photo upload unavailable');
    expect(reserved).toHaveBeenCalledWith('subject-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never completes a subject after upload aborts', async () => {
    Object.defineProperty(global.crypto, 'randomUUID', { configurable: true, value: () => 'd273fa59-ddbd-4b80-9d6a-54b3ff1f0c65' });
    const controller = new AbortController(), reserved = jest.fn();
    const file = { type: 'image/png', size: 4, arrayBuffer: async () => new Uint8Array([0, 128, 255, 65]).buffer } as File;
    const fetchMock = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
      subjectRef: 'subject-1', state: 'issued', method: 'PUT', uploadUrl: 'https://storage.example/upload',
      expiresAt: Date.now() + 60000, headers: { 'Content-Type': 'image/png', 'Content-Length': '4',
        'Content-MD5': 'jwcFuDXVZk0BHbHsyugCAQ==' },
    }) }).mockImplementationOnce(async () => { controller.abort(); throw new DOMException('Aborted', 'AbortError'); });
    global.fetch = fetchMock;
    await expect(uploadPhotoSubject({ file, recordingId: 'recording', authorizationRef: 'ref',
      signal: controller.signal, onReserved: reserved })).rejects.toMatchObject({ name: 'AbortError' });
    expect(reserved).toHaveBeenCalledWith('subject-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

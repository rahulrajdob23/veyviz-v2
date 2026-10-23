jest.mock('@google-cloud/storage', () => {
  const save = jest.fn().mockResolvedValue(undefined);
  const getSignedUrl = jest.fn().mockResolvedValue(['https://example.test/object']);
  const file = jest.fn(() => ({ save, getSignedUrl }));
  const bucket = jest.fn(() => ({ file }));

  return {
    Storage: jest.fn(() => ({ bucket })),
    __mocked: { save, getSignedUrl, bucket, file },
  };
});

jest.mock('./upload-security', () => {
  const actual = jest.requireActual('./upload-security');
  return {
    ...actual,
    scanBufferWithClamAv: jest.fn().mockResolvedValue({
      engine: 'clamav',
      status: 'clean',
      response: 'stream: OK',
    }),
  };
});

const { __mocked: storageMock } = jest.requireMock('@google-cloud/storage') as {
  __mocked: { save: jest.Mock };
};
import { scanBufferWithClamAv } from './upload-security';
import { StorageService } from './storage.service';

describe('Watchlist StorageService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      GCS_PROJECT_ID: 'test-project',
      CLAMAV_REQUIRED: 'true',
      CLAMAV_HOST: 'clamav',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('rejects uploads whose bytes do not match the declared image type', async () => {
    const service = new StorageService();
    const fakePdf = Buffer.from('%PDF-1.7\n', 'utf8').toString('base64');

    await expect(
      service.uploadDataUrl(
        'watchlist-bucket',
        'watchlist',
        `data:image/png;base64,${fakePdf}`,
        'face.png',
      ),
    ).rejects.toThrow(/allowed file signature/i);
  });

  it('scans accepted uploads before persisting them', async () => {
    const service = new StorageService();
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
    ]).toString('base64');

    await expect(
      service.uploadDataUrl(
        'watchlist-bucket',
        'watchlist',
        `data:image/png;base64,${png}`,
        'face.png',
      ),
    ).resolves.toMatchObject({
      key: 'watchlist/face.png',
      url: 'https://example.test/object',
    });

    expect(scanBufferWithClamAv).toHaveBeenCalledTimes(1);
    expect(storageMock.save).toHaveBeenCalledTimes(1);
  });
});

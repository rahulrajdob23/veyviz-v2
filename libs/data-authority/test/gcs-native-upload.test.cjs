const { strict: assert } = require('node:assert');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { test } = require('node:test');

const adapterPath = require.resolve('@veyviz/data-authority/dist/storage/gcs-object-storage');
const loadStorage = createRequire(adapterPath);
const { Storage } = loadStorage('@google-cloud/storage');
const { OAuth2Client } = createRequire(loadStorage.resolve('@google-cloud/storage'))('google-auth-library');
const { GcsRecordingObjectStorage } = require(adapterPath);

test('the GCS SDK preserves request bounds and selects the create-only resumable URL', async () => {
  const authClient = new OAuth2Client();
  const requests = [];
  authClient.request = async (options) => {
    requests.push(options);
    return { headers: { location: 'https://storage.googleapis.com/upload/storage/v1/b/fixture-alerts/o?upload_id=fixture' } };
  };
  const sdk = new Storage({ projectId: 'fixture-project', authClient });
  const storage = new GcsRecordingObjectStorage(() => sdk);
  const upload = await storage.createNativeUploadSession({ bucketName: 'fixture-alerts', objectKey: 'fixture/photo.jpg' }, {
    bindingHash: `sha256:${'a'.repeat(64)}`,
    expectedContentType: 'image/jpeg',
    expectedSizeBytes: 3,
    md5Base64: createHash('md5').update('jpg').digest('base64'),
    expiresAt: Date.now() + 60_000,
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'POST');
  assert.equal(String(requests[0].url), 'https://storage.googleapis.com/upload/storage/v1/b/fixture-alerts/o');
  assert.equal(requests[0].params.uploadType, 'resumable');
  assert.equal(requests[0].params.ifGenerationMatch, 0);
  assert.equal(requests[0].timeout, 5000);
  assert.ok(requests[0].signal instanceof AbortSignal);
  assert.equal(upload.headers['Content-Range'], 'bytes 0-2/3');
  assert.equal(upload.session.protocol, 'gcs-resumable-v1');
});

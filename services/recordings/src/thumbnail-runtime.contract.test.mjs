import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);

test('recordings runtime includes ffmpeg and bounds thumbnail extraction resources', async () => {
  const [dockerfile, source] = await Promise.all([
    readFile(new URL('Dockerfile', root), 'utf8'),
    readFile(new URL('src/services/recordings.service.ts', root), 'utf8'),
  ]);

  assert.match(dockerfile, /RUN apk add --no-cache ffmpeg/);
  assert.match(source, /THUMBNAIL_TIMEOUT_MS = 15_000/);
  assert.match(source, /THUMBNAIL_MAX_INPUT_BYTES = 64 \* 1024 \* 1024/);
  assert.match(source, /THUMBNAIL_MAX_OUTPUT_BYTES = 2 \* 1024 \* 1024/);
  assert.match(source, /THUMBNAIL_MAX_STDERR_BYTES = 64 \* 1024/);
  assert.match(source, /ffmpeg\.kill\('SIGKILL'\)/);
  assert.match(source, /'-threads',\s*'1'/);
  assert.match(source, /recording thumbnail generation failed/);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

// A recording playback runtime delivers its source through a callback fixed when it is
// built, so one instance can only ever feed the screen that supplied that callback. The
// app used to build one at start with `() => undefined` and hand it to every screen as
// `services.playbackRuntime`: a handle that looked usable, was read by nobody, and would
// have played nothing for the first screen that reached for it. The screen that plays
// recordings builds its own. Nothing shared may offer that choice again.
test('the services container offers no shared recording playback runtime', () => {
  assert.doesNotMatch(read('./ServicesContext.tsx'), /playbackRuntime/);
});

test('the app builds no playback runtime whose source callback discards the source', () => {
  const source = read('../RedesignV2App.tsx');
  assert.doesNotMatch(source, /playbackRuntime/);
  assert.doesNotMatch(source, /createExpoRecordingPlaybackRuntimeFromEnv/);
});

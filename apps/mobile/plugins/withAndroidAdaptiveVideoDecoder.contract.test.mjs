import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(
  new URL('./withAndroidAdaptiveVideoDecoder.js', import.meta.url),
  'utf8',
);

test('Android decoder plugin installs truthful H265 hardware/software fallback', () => {
  assert.match(source, /HardwareVideoDecoderFactory/);
  assert.match(source, /VeyvizSoftwareMediaCodecVideoDecoderFactory/);
  assert.match(source, /MediaCodecUtils\.isSoftwareOnly/);
  assert.match(source, /new VideoDecoderFallback\(fallback, primary\)/);
  assert.doesNotMatch(source, /new SoftwareVideoDecoderFactory/);
  assert.match(source, /WebRTCModuleOptions\.getInstance\(\)\.videoDecoderFactory/);
  assert.doesNotMatch(source, /tenant|pukalakkatt|kgf|sparemate/i);
});

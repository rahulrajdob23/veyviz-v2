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
  assert.match(source, /io\.github\.webrtc-sdk:android:144\.7559\.09/);
  assert.match(source, /dependencySubstitution/);
  assert.match(source, /substitute module\('org\.jitsi:webrtc'\)/);
  assert.doesNotMatch(source, /io\.github\.webrtc-sdk:android:[^'"\s]*\+/);
  assert.doesNotMatch(source, /new SoftwareVideoDecoderFactory/);
  assert.match(source, /WebRTCModuleOptions\.getInstance\(\)\.videoDecoderFactory/);
  assert.match(source, /H264AndSoftwareVideoEncoderFactory/);
  assert.match(source, /WebRTCModuleOptions\.getInstance\(\)\.videoEncoderFactory/);
  assert.match(source, /when either[\s\S]*one is null/);
  assert.match(source, /class MainApplication\[\^\{\]\*\\\{/);
  assert.match(source, /init \{/);
  assert.doesNotMatch(
    source,
    /super\.onCreate\(\)[;\s]*WebRTCModuleOptions\.getInstance\(\)\.videoDecoderFactory/,
  );
  assert.match(source, /VeyvizMediaCapabilitiesModule/);
  assert.match(source, /VeyvizMediaCapabilitiesPackage/);
  assert.match(source, /new MediaCodecList\(MediaCodecList\.ALL_CODECS\)/);
  assert.match(source, /codecInfo\.isSoftwareOnly\(\)/);
  assert.match(source, /hardwareVideoCodecs/);
  assert.match(source, /softwareVideoCodecs/);
  assert.match(source, /maxDecodeWidth/);
  assert.match(source, /maxDecodeHeight/);
  assert.doesNotMatch(source, /tenant|pukalakkatt|kgf|sparemate/i);
});

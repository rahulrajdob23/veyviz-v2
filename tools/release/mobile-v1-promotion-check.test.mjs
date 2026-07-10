import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMobileV1ReleaseManifestTemplate } from '../quality/mobile-v1-release-manifest-template.mjs';
import { validateMobileV1PromotionManifest } from './mobile-v1-promotion-check.mjs';

test('mobile promotion rejects a held template', () => {
  const manifest = buildMobileV1ReleaseManifestTemplate();
  const result = validateMobileV1PromotionManifest(manifest, { requireArtifacts: false });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /decision must be advance/);
  assert.match(result.errors.join('\n'), /template manifests cannot authorize/);
});

test('mobile promotion accepts structurally valid advance intent only when explicitly requested', () => {
  const manifest = buildMobileV1ReleaseManifestTemplate({ decision: 'advance' });
  delete manifest.templateNotice;
  const result = validateMobileV1PromotionManifest(manifest, { requireArtifacts: false });
  assert.equal(result.ok, true);
});

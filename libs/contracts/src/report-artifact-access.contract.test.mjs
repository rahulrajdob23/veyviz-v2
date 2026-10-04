import test from 'node:test';
import assert from 'node:assert/strict';
import {reportArtifactReadRequestSchema, reportArtifactMetadataSchema, reportArtifactAccessScopeSchema,
  reportArtifactReadResponseSchema, MAX_REPORT_ARTIFACT_BYTES} from '../dist/report-artifact-access.js';

test('artifact access contract admits only bounded owner authority and private-free metadata', () => {
  const input = {tenantId: 'tenant-a', reportRunId: 'run-a', allowedCameraIds: ['registry-a'], includeBytes: true};
  assert.deepEqual(reportArtifactReadRequestSchema.parse(input), input);
  for (const added of [{site: 'site-a'}, {bucket: 'private'}, {generation: '1'}])
    assert.throws(() => reportArtifactReadRequestSchema.parse({...input, ...added}));
  assert.throws(() => reportArtifactReadRequestSchema.parse({...input, allowedCameraIds: ['registry-a', 'registry-a']}));
  for (const siteId of ['all', '']) assert.throws(() => reportArtifactAccessScopeSchema.parse({
    basis: 'topology_owner_v1', tenantId: 'tenant-a', siteId, cameraIds: ['registry-a']}));
  const metadata = {reportId: 'run-a', filename: 'original.pdf', contentType: 'application/pdf', version: 'a'.repeat(64),
    sizeBytes: 12, generatedAt: '2026-10-02T00:00:00.000Z'};
  assert.deepEqual(reportArtifactMetadataSchema.parse(metadata), metadata);
  assert.throws(() => reportArtifactMetadataSchema.parse({...metadata, objectKey: 'private'}));
  assert.throws(() => reportArtifactMetadataSchema.parse({...metadata, filename: 'x\r\nInjected'}));
  assert.throws(() => reportArtifactReadResponseSchema.parse({...metadata, sizeBytes: MAX_REPORT_ARTIFACT_BYTES + 1}));
  assert.throws(() => reportArtifactReadResponseSchema.parse({...metadata, bytesBase64: 'invalid!'}));
});

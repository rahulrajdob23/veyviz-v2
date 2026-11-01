import { readFileSync } from 'node:fs';
import path from 'node:path';

const source = readFileSync(path.join(__dirname, 'VideoCanvasOverlay.tsx'), 'utf8');
describe('Drawing recovery integration source wiring', () => {
  it('loads calibration without automatically retrying a publication', () => {
    const start = source.indexOf('setPublicationPending(Boolean(readPendingCameraPublication(scope, calibrationRegistryId)))');
    const end = source.indexOf('}, [calibrationRegistryId, sourceType, scope,', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const load = source.slice(start, end);
    expect(load).toContain('getCameraCalibration(calibrationRegistryId, { scope, signal: pwaLifetime.controller.signal })');
    expect(load).toContain('if (cancelled || !pwaCurrent()) return;');
    expect(load).toContain('cancelled = true;');
    expect(source).toContain('return () => pwaLifetime.controller.abort();');
    expect(load).not.toContain('publishCameraCalibration(');
    expect(load).not.toContain('saveCameraCalibrationDraft(');
    expect(load).not.toContain('clearPendingCameraPublication(');
  });
  it('restores only local editor state after current auth, permissions, camera read and scope checks', () => {
    const restore = source.slice(source.indexOf('const handleRestoreCheckpoint ='), source.indexOf('const discardCheckpoint ='));
    expect(restore).toContain("sessionStatus !== 'authenticated'");
    expect(restore).toContain('session?.error');
    expect(restore).toContain('accessError');
    expect(restore).toContain('camerasStale');
    expect(restore).toContain('calibrationReadReadyRef.current !== calibrationRegistryId');
    expect(restore).toContain('drawingCheckpointMatches(');
    expect(restore).toContain('restoreEditor(saved.state)');
    expect(restore).not.toMatch(/(?:publishCameraCalibration|saveCameraCalibrationDraft|persistRois)\(/);
  });
  it('checkpoints editor facts without frame, stream, credential or request payloads', () => {
    const start = source.indexOf('const editorSnapshot = {');
    const snapshot = source.slice(start, source.indexOf('};', start));
    expect(snapshot).not.toMatch(/capturedFrame|rtspUrl|accessToken|idToken|sessionHandle|publishRequestId/);
    expect(source).toContain('retryUncertainDrawingPublication(pending,');
    expect(source).toContain('attemptedPublishRequestId = pending.publishRequestId');
    expect(source).toContain("user: session?.subject?.trim() ?? ''");
    expect(source).toMatch(/if \(writeDrawingCheckpoint\([\s\S]*?\)\) \{\s*checkpointFingerprintRef\.current = fingerprint;/);
  });
});

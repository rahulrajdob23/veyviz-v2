import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ZONES_NOT_READ, canReplaceCameraZones, zonesReadFrom } from './zone-save-guard';

// The zone editor saves by replacing every zone on a camera. Switching camera starts a read, and
// until that read lands the canvas still holds the previous camera's zones. Walk that sequence.
describe('zones can only be written back to the camera they were read from', () => {
  it('blocks a replace while the newly selected camera is still loading', () => {
    let readFor = zonesReadFrom('cam-a', true);
    expect(canReplaceCameraZones(readFor, 'cam-a')).toBe(true);

    // Operator picks cam-b. The read has been started and has not come back.
    readFor = ZONES_NOT_READ;
    expect(canReplaceCameraZones(readFor, 'cam-b')).toBe(false);

    // It comes back empty-handed.
    readFor = zonesReadFrom('cam-b', false);
    expect(canReplaceCameraZones(readFor, 'cam-b')).toBe(false);

    // It comes back with cam-b's zones.
    readFor = zonesReadFrom('cam-b', true);
    expect(canReplaceCameraZones(readFor, 'cam-b')).toBe(true);
  });

  it('never lets one camera zones be written onto another', () => {
    expect(canReplaceCameraZones(zonesReadFrom('cam-a', true), 'cam-b')).toBe(false);
  });

  it('refuses when there is no camera to write to', () => {
    expect(canReplaceCameraZones(ZONES_NOT_READ, '')).toBe(false);
    expect(canReplaceCameraZones(zonesReadFrom('', true), '')).toBe(false);
  });
});

// A read that failed and a read that legitimately returned nothing are not the same thing.
// Rendering the second message for the first case is the defect class this product keeps
// shipping: the screen states, in plain words, that the operator's configuration is empty.
describe('a failed read is never rendered as a confident empty result', () => {
  const read = (...segments: string[]) =>
    readFileSync(path.join(__dirname, '..', ...segments), 'utf8');

  it('inventory analytics data separates "could not load" from "none configured"', () => {
    const source = read('app', '[locale]', 'inventory', 'page.tsx');

    expect(source).toContain('setAnalyticsFailed(true);');
    expect(source).toContain('copy.analytics.loadFailed');
    // The failure branch has to be tested before the empty branch, otherwise the empty
    // message wins and the failure message is unreachable. `lastIndexOf` skips the earlier
    // `analyticsLoading && analyticsItems.length === 0` guard, which is a different branch.
    expect(source.indexOf('analyticsFailed ? (')).toBeLessThan(
      source.lastIndexOf('analyticsItems.length === 0 ? ('),
    );
  });

  it('watchlist keeps a failed recipient lookup from accusing saved recipients', () => {
    const workspace = read('components', 'watchlist', 'watchlist-workspace.tsx');
    const sheet = read('components', 'watchlist', 'watchlist-person-editor-sheet.tsx');

    expect(workspace).toContain('setRecipientsUnavailable(true);');
    expect(workspace).toContain("t('policy.recipientsUnavailable')");
    expect(sheet).toContain("t('personPolicy.recipientsUnavailable')");
    // With no list to compare against, every saved recipient looks missing, and each one is
    // offered a Remove button. Suppress the comparison rather than invite the deletion.
    expect(workspace).toContain('const broken = recipientsUnavailable');
  });

  it('notification routing never invents recipients from the watchlist subscribers', () => {
    const source = read('app', '[locale]', 'settings', 'page.tsx');

    // Saving is a whole-list PUT. A guessed list on screen is a list the operator will edit and
    // then write over the tenant's real routing.
    expect(source).toContain('setRoutingLoadFailed(true);');
    expect(source).toContain('if (routingLoadFailed) {');
    expect(source).not.toContain('useWatchlist');
    expect(source.indexOf('if (routingLoadFailed) {')).toBeLessThan(
      source.indexOf("method: 'PUT'"),
    );
  });

  it('the zone editor refuses to save zones it never managed to read', () => {
    const source = read('components', 'drawing', 'VideoCanvasOverlay.tsx');

    // `persistRois` PUTs the whole camera. An empty canvas after a failed read is not an empty
    // camera, and saving it deletes every zone the camera really has.
    expect(source).toContain('if (!canReplaceCameraZones(roisReadForCamera, cameraKey)) {');
    expect(source).toContain('UI_TEXT.zonesLoadFailedSaveBlocked');
    expect(
      source.indexOf('if (!canReplaceCameraZones(roisReadForCamera, cameraKey)) {'),
    ).toBeLessThan(source.indexOf("method: 'PUT'"));

    // The guard is only worth anything if it is re-armed when a read BEGINS. Slice out the load
    // effect and require the re-arm to happen before the effect's first `await`: after any await,
    // the operator has already had the chance to hit Clear while the guard still holds the
    // previous camera's verdict.
    const loadEffect = source.slice(
      source.indexOf('const cameraKey = resolveCameraKey(selectedCameraId);'),
      source.indexOf('void loadRois();'),
    );
    expect(loadEffect).toContain('setRoisReadForCamera(ZONES_NOT_READ);');
    expect(loadEffect.indexOf('setRoisReadForCamera(ZONES_NOT_READ);')).toBeLessThan(
      loadEffect.indexOf('await '),
    );

    const drawing = read('i18n', 'messages', 'drawing.ts');
    expect(drawing).toContain('zonesLoadFailedSaveBlocked:');
  });

  it('a cached snapshot does not make a failed server read count as a successful one', () => {
    const source = read('components', 'drawing', 'VideoCanvasOverlay.tsx');

    // topology now answers 500 when any stored zone is unreadable, rather than returning a
    // silently shortened list. That 500 lands in this catch. If a locally cached snapshot were
    // allowed to stand in for the read, the guard would report "these are this camera's zones"
    // and the next save - a whole-camera replace - would delete the real ones. The snapshot may
    // be shown; it may not authorise a write.
    const loadFailure = source.slice(
      source.indexOf('} catch (error) {'),
      source.indexOf("console.warn('[Polygons] load failed', error);"),
    );
    expect(loadFailure.length).toBeGreaterThan(0);
    expect(loadFailure).toContain('setRoisReadForCamera(ZONES_NOT_READ);');
    expect(loadFailure).not.toContain('zonesReadFrom(cameraKey, Boolean(snapshot))');
  });

  it('the operations ledger says so when a section came back empty because it failed', () => {
    const source = read('components', 'operations-ledger', 'operations-ledger-workspace.tsx');

    expect(source).toContain('failedSections += 1;');
    expect(source).toContain('setError(opsCopy.partialLoadFailed);');
    expect(read('lib', 'operations-ledger-copy.ts')).toContain('partialLoadFailed:');
  });

  it('ships both messages in both locales', () => {
    for (const locale of ['en', 'ar'] as const) {
      const messages = JSON.parse(read('i18n', 'messages', `${locale}.json`));
      const workspace = messages.watchlist.workspace;
      expect(typeof workspace.policy.recipientsUnavailable).toBe('string');
      expect(typeof workspace.personPolicy.recipientsUnavailable).toBe('string');
    }

    const inventory = read('i18n', 'messages', 'inventory.ts');
    expect(inventory).toContain('loadFailed:');
  });
});

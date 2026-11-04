import { execFileSync } from 'node:child_process';
import { INVENTORY_MESSAGES } from '@/i18n/messages/inventory';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { camerasWithoutVisibleAgent, inventoryCameraName } from './inventory-presentation';

describe('inventory current resource names (English)', () => {
  it.each(['  West-wing Camera  ', 'hil-cam-01', 'ai_rule_CUSTOM', 'full-screen-cinemas-ground-corridoor'])(
    'preserves the authorized configured camera name %s for both reference forms', (name) => {
      const cameras = [{ id: 'registry-row-01', cameraId: 'hil-cam-01', agentId: 'floor-01', name }];
      expect(inventoryCameraName('registry-row-01', 'floor-01', cameras, 'en')).toBe(name);
      expect(inventoryCameraName('hil-cam-01', 'floor-01', cameras, 'en')).toBe(name);
    },
  );

  it('prefers the current registry record when a reference also matches another camera code', () => {
    const cameras = [
      { id: 'other-record', cameraId: 'registry-row-01', agentId: 'floor-01', name: 'Other camera' },
      { id: 'registry-row-01', cameraId: 'hil-cam-01', agentId: 'floor-02', name: 'Renamed entrance' },
    ];
    expect(inventoryCameraName('registry-row-01', 'floor-01', cameras, 'en')).toBe('Renamed entrance');
  });

  it('does not substitute IDs for missing names or references outside the authorized inventory', () => {
    const cameras = [{ id: 'registry-row-01', cameraId: 'hil-cam-01', agentId: 'floor-01', name: '   ' }];
    expect(inventoryCameraName('hil-cam-01', 'floor-01', cameras, 'en')).toBe('Camera name unavailable');
    expect(inventoryCameraName('deleted-or-out-of-scope', 'floor-01', cameras, 'en')).toBe('Camera name unavailable');
    expect(inventoryCameraName('hil-cam-01', 'floor-01', [], 'en')).toBe('Camera name unavailable');
  });

  it('resolves repeated camera codes only within the referenced floor and preserves its exact name', () => {
    const cameras = [
      { id: 'foreign-camera', cameraId: 'cam-01', agentId: 'floor-02', name: 'Foreign camera' },
      { id: 'current-camera', cameraId: 'cam-01', agentId: 'floor-01', name: '  cam-01 west-wing  ' },
    ];
    expect(inventoryCameraName('cam-01', 'floor-01', cameras, 'en')).toBe('  cam-01 west-wing  ');
    expect(inventoryCameraName('cam-01', 'missing-floor', cameras, 'en')).toBe('Camera name unavailable');
    expect(inventoryCameraName('cam-01', '', cameras, 'en')).toBe('Camera name unavailable');
  });

  it('does not pick the first camera when a code is ambiguous within the referenced floor', () => {
    const cameras = [
      { id: 'camera-a', cameraId: 'cam-01', agentId: 'floor-01', name: 'First camera' },
      { id: 'camera-b', cameraId: 'cam-01', agentId: 'floor-01', name: 'Second camera' },
    ];
    expect(inventoryCameraName('cam-01', 'floor-01', cameras, 'en')).toBe('Camera name unavailable');
  });

  it.each(['site', 'floor', 'zone'])(
    'retains exact configured %s names and uses truthful missing-name copy', (kind) => {
      expect(displayResourceName('  west-wing_01  ', kind, 'en')).toBe('  west-wing_01  ');
      const missing = `${kind[0].toUpperCase()}${kind.slice(1)} name unavailable`;
      expect(displayResourceName(undefined, kind, 'en')).toBe(missing);
      expect(displayResourceName('', kind, 'en')).toBe(missing);
      expect(displayResourceName('   ', kind, 'en')).toBe(missing);
    },
  );
});

describe('inventory camera counts (English)', () => {
  it('renders zero, singular and plural counts with the actual message translator', () => {
    const rendered = JSON.parse(execFileSync(process.execPath, [
      '--input-type=module', '-e',
      `import { createTranslator } from 'next-intl';
       const translate = createTranslator({locale: 'en', messages: JSON.parse(process.argv[1]), namespace: 'inventory.cameras'});
       console.log(JSON.stringify([0, 1, 2, 50].map(count => translate('countLabel', {count}))));`,
      JSON.stringify(INVENTORY_MESSAGES.en),
    ], { encoding: 'utf8' }));
    expect(rendered).toEqual(['0 cameras', '1 camera', '2 cameras', '50 cameras']);
  });
});


describe('camera rows with inaccessible floor metadata', () => {
  it('retains only the owner-returned camera whose parent is not visible', () => {
    const authorized = [{ id: 'scoped-camera', agentId: 'masked-floor', name: 'Gate camera' }, { id: 'visible-camera', agentId: 'floor-a', name: 'Lobby camera' }];
    const unavailable = camerasWithoutVisibleAgent(authorized, [{ id: 'floor-a' }]);
    expect(unavailable).toEqual([authorized[0]]);
    expect(unavailable.some(camera => camera.id === 'foreign-camera')).toBe(false);
    expect(camerasWithoutVisibleAgent([], [])).toEqual([]);
    expect(camerasWithoutVisibleAgent(authorized, [{ id: 'floor-a' }, { id: 'masked-floor' }])).toEqual([]);
  });
});

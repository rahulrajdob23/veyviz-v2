/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { InventoryCamera } from '@veyviz/shared';
import { namedInfrastructureGroups, QueueResourceFilters } from './queue-resource-filters';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
let mockPermissions = ['topology.ai_rule_criteria.read', 'topology.polygons.read'];
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { permissions: mockPermissions }, loading: false }) }));
let mockZoneStale = false;
jest.mock('@/hooks/use-mock-data', () => ({ useZonesRegistry: () => ({ zones: [
  { id: 'zone-a', floorId: 'floor-a', name: '  inventory_code-zone  ' },
  { id: 'zone-foreign', floorId: 'floor-other', name: 'Foreign inventory zone' },
], loading: false, error: null, stale: mockZoneStale }) }));

describe('English Analytics configured names', () => {
  it('resolves compatible ID and legacy rows without treating unknown machine strings as configured names', () => {
    const rows = namedInfrastructureGroups([
      { name: 'old-floor-code', resourceId: 'floor-a', count: 3 },
      { name: 'floor-a', count: 2 },
      { name: '  CAM-Code_floor  ', count: 1 },
      { name: 'unknown-machine-reference', count: 4 },
    ], 'all', [{ id: 'floor-a', name: '  CAM-Code_floor  ' }], 'floor', 'en');
    expect(rows).toEqual([
      expect.objectContaining({ name: '  CAM-Code_floor  ', count: 5 }),
      expect.objectContaining({ name: 'Floor name unavailable', count: 4 }),
      expect.objectContaining({ name: '  CAM-Code_floor  ', count: 1 }),
    ]);
    expect(JSON.stringify(rows.map((row) => row.name))).not.toContain('unknown-machine-reference');
  });

  it('keeps duplicate configured names distinct by resource ID and adds available location context', () => {
    const rows = namedInfrastructureGroups([
      { name: 'old-a', resourceId: 'a', count: 2 }, { name: 'old-b', resourceId: 'b', count: 3 },
    ], 'all', [{ id: 'a', name: 'Same name', context: 'North site' }, { id: 'b', name: 'Same name', context: 'South site' }], 'floor', 'en');
    expect(rows.map((row) => [row.resourceId, row.name, row.count])).toEqual([
      ['b', 'Same name · South site', 3], ['a', 'Same name · North site', 2],
    ]);
    expect(namedInfrastructureGroups([{ name: 'formerly named', resourceId: 'deleted', count: 1 }], 'all', [], 'floor', 'en')[0]?.name).toBe('Floor name unavailable');
  });

  const camera = { id: 'camera-a', name: 'Configured camera', permitted: true } as InventoryCamera;
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const changed = jest.fn();
  let filters = { cameraId: 'camera-a', zoneId: '', ruleIntent: '', ruleId: '', geometryId: '' };
  const render = async (cameras = [camera]) => act(async () => root.render(<QueueResourceFilters filters={filters} cameras={cameras} floors={[{ id: 'floor-a', name: 'North floor' }]} onChange={changed} />));
  beforeEach(() => {
    mockPermissions = ['topology.ai_rule_criteria.read', 'topology.polygons.read'];
    mockZoneStale = false;
    filters = { cameraId: 'camera-a', zoneId: '', ruleIntent: '', ruleId: '', geometryId: '' };
    changed.mockClear();
    global.fetch = jest.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('/drawing-rules')
      ? { data: [{ ruleId: 'rule-a', name: '  rule_code-like  ' }, { ruleId: 'gone-rule', name: 'Deleted rule', withdrawn: true }] }
      : { data: { published: { entranceLines: [], perimeterPolygons: [{ id: 'geometry-a', name: '  loading-bay  ' }], ignoreRegions: [] },
        draft: { perimeterPolygons: [{ id: 'draft-area', name: 'Unpublished area' }] } } } })) as jest.Mock;
    host = document.createElement('div');
    root = createRoot(host);
  });
  afterEach(async () => act(async () => root.unmount()));

  it('renders authorized configured names, keeps drawn areas separate and sends selected IDs to the existing filters', async () => {
    await render();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('  rule_code-like  ');
    expect(host.textContent).toContain('  loading-bay  ');
    expect(host.textContent).not.toMatch(/Foreign inventory zone|Deleted rule|Unpublished area/);
    const select = host.querySelector('select[aria-label="areaLabel"]') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.value)).toEqual(['', 'geometry-a']);
    await act(async () => { select.value = 'geometry-a'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(changed).toHaveBeenCalledWith('geometryId', 'geometry-a');
    const rule = host.querySelector('select[aria-label="ruleLabel"]') as HTMLSelectElement;
    await act(async () => { rule.value = 'rule-a'; rule.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(changed).toHaveBeenCalledWith('ruleId', 'rule-a');
    expect(host.querySelector('input')).toBeNull();
  });

  it('does no resource reads for unselected, out-of-scope or denied cameras', async () => {
    await render([]);
    expect(global.fetch).not.toHaveBeenCalled();
    mockPermissions = [];
    await render();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(host.textContent).not.toMatch(/Loading names|rule_code-like|loading-bay/);
    expect((host.querySelector('select[aria-label="ruleLabel"]') as HTMLSelectElement).disabled).toBe(true);
  });

  it('retains selected IDs on failed lookups and withholds stale names', async () => {
    filters = { ...filters, zoneId: 'zone-a', ruleId: 'rule-a', geometryId: 'geometry-a' };
    global.fetch = jest.fn().mockRejectedValue(new Error('Denied or unavailable'));
    mockZoneStale = true;
    await render();
    for (const [label, value, unavailable] of [
      ['zoneLabel', 'zone-a', 'Zone name unavailable'], ['ruleLabel', 'rule-a', 'Rule name unavailable'], ['areaLabel', 'geometry-a', 'Area name unavailable'],
    ]) {
      const select = host.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
      expect(select.value).toBe(value);
      expect(select.selectedOptions[0]?.textContent).toBe(unavailable);
    }
    expect(changed).not.toHaveBeenCalled();
    expect(host.textContent).not.toMatch(/inventory_code-zone|rule_code-like|loading-bay/);
  });
});

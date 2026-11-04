/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import DrawingRuleSetEditor from './DrawingRuleSetEditor';
import { createDrawingRuleSet } from '@/lib/calibration/drawing-rule-set-editor';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useMessages: () => ({}) }));

it('allows clearing a mapped type while taxonomy is unavailable without offering stale types', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); const root = createRoot(host); const onChange = jest.fn();
  const geometry = { id: 'shape-a', type: 'polygon' as const, name: 'Rule', intent: 'queue_zone' as const,
    points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.1 }, { x: 0.8, y: 0.8 }] };
  let next = 0;
  const value = createDrawingRuleSet(geometry, 'UTC', () => `stable-${++next}`);
  value.rules[0].alertTypeKey = 'current';
  const props = { runtimeAvailable: true, publicationAvailable: true, value,
    geometries: [geometry], selectedGeometryId: geometry.id, selectedRuleId: value.rules[0].ruleId,
    alertTypes: [{ key: 'current', label: 'Current', enabled: true }, { key: 'stale', label: 'Stale', enabled: true }],
    taxonomyReady: false, taxonomyLoading: false, onRetryTaxonomy: jest.fn(), settingsHref: '/settings', onChange,
    onSelect: jest.fn(), onAction: jest.fn(), onGeometryName: jest.fn(), floors: [], zones: [], onGeometryTarget: jest.fn(), onGeometryPatch: jest.fn() } as unknown as React.ComponentProps<typeof DrawingRuleSetEditor>;
  const render = async () => { await act(async () => root.render(<DrawingRuleSetEditor {...props} />)); };
  const select = () => host.querySelector<HTMLSelectElement>('select[aria-label="Alert Type"]')!;
  await render();
  expect(select().disabled).toBe(false);
  expect(Array.from(select().options, (option) => option.value)).toEqual(['', 'current']);
  const forged = new Option('Forged', 'forged');
  await act(async () => { select().add(forged); select().value = 'forged'; select().dispatchEvent(new Event('change', { bubbles: true })); });
  expect(onChange).not.toHaveBeenCalled();
  forged.remove();
  await act(async () => { select().value = ''; select().dispatchEvent(new Event('change', { bubbles: true })); });
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ rules: [expect.objectContaining({ alertTypeKey: undefined })] }));
  props.value = { ...props.value, rules: [{ ...props.value.rules[0], alertTypeKey: undefined }] };
  await render();
  expect(Array.from(select().options, (option) => option.value)).toEqual(['']);
  props.taxonomyReady = true;
  await render();
  expect(Array.from(select().options, (option) => option.value)).toEqual(['', 'current', 'stale']);
  await act(async () => { select().value = 'stale'; select().dispatchEvent(new Event('change', { bubbles: true })); });
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ rules: [expect.objectContaining({ alertTypeKey: 'stale' })] }));
  await act(async () => root.unmount());
});

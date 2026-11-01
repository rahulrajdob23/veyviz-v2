/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { CameraCalibrationModel, CameraCalibrationValidationError } from '@veyviz/shared';
import type { DrawingRuleSetDraft, DrawingRuntimeCapabilitiesV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { canAccessAdminDrawingTools } from '@/lib/access-control';
import { SavedPublicationDiagnostics, canRetryDrawingPublication, sameSavedDrawingDraft } from './VideoCanvasOverlay';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const copy = {
  savedDiagnosticsTitle: 'Saved publication check',
  savedDiagnosticsPreservesPublished: 'Previous publication remains in place if present.',
  savedDiagnosticsRefresh: 'Recheck availability',
  savedHandoffDisabled: 'Enable a compatible runtime.',
  savedRuntimeUnavailable: 'Check the runtime connection.',
  savedMeasurementUnsupported: 'Review the affected binding.',
  savedPredicateUnsupported: 'Review the affected rule.',
};
const error = (code: string): CameraCalibrationValidationError => ({
  code, severity: 'error', message: 'untrusted owner text', path: ['drawingRuleSet'],
});

it('renders saved owner diagnostics, hides edited or changed-scope state and rechecks without using owner text', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const recheck = jest.fn();
  const render = async (errors: CameraCalibrationValidationError[], dirty: boolean, runtimeUnknown = false, refreshing = false) => {
    await act(async () => { root.render(<SavedPublicationDiagnostics errors={errors} dirty={dirty} copy={copy}
      onRefresh={recheck} refreshing={refreshing} runtimeUnknown={runtimeUnknown} />); });
  };
  try {
    await render(['drawing_handoff_disabled', 'drawing_runtime_unavailable', 'drawing_measurement_unsupported', 'drawing_predicate_unsupported', 'unrelated']
      .map(error), false);
    expect(host.textContent).toContain(copy.savedDiagnosticsTitle);
    expect(host.textContent).toContain(copy.savedHandoffDisabled);
    expect(host.textContent).toContain(copy.savedRuntimeUnavailable);
    expect(host.textContent).toContain(copy.savedMeasurementUnsupported);
    expect(host.textContent).toContain(copy.savedPredicateUnsupported);
    expect(host.textContent).toContain(copy.savedDiagnosticsPreservesPublished);
    expect(host.textContent).not.toContain('untrusted owner text');
    await act(async () => { host.querySelector('button')!.click(); });
    expect(recheck).toHaveBeenCalledTimes(1);
    await render([error('drawing_runtime_unavailable')], true);
    expect(host.querySelector('[data-testid="saved-publication-diagnostics"]')).toBeNull();
    await render([], false);
    expect(host.textContent).not.toContain(copy.savedDiagnosticsTitle);
    await render([], false, true);
    expect(host.textContent).toContain(copy.savedRuntimeUnavailable);
    await render([], false, true, true);
    expect(host.querySelector('button')?.disabled).toBe(true);
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});

it('allows a fresh server retry only for an advertised V2 and locally reviewed rule set', () => {
  const ruleSet = { schemaVersion: '2', bindings: [], rules: [{ enabled: true, reviewStatus: 'approved' }] } as unknown as DrawingRuleSetDraft;
  const stale = { schemaVersion: 2, tenantId: 'tenant-a', evaluatorVersion: 'scalar-v2-1', available: false,
    supportedPredicates: [], supportedMeasurementKinds: [] } as DrawingRuntimeCapabilitiesV2;
  expect(canRetryDrawingPublication(ruleSet, 1, null, true, true)).toBe(false);
  expect(canRetryDrawingPublication(ruleSet, 1, stale, true, true)).toBe(true);
  expect(canRetryDrawingPublication({ ...ruleSet, rules: [{ ...ruleSet.rules[0], reviewStatus: 'review_required' }] }, 1, stale, true, true)).toBe(false);
  expect(canRetryDrawingPublication(null, 0, null, true, true)).toBe(false);
  expect(canAccessAdminDrawingTools({ roles: ['admin'], permissions: [], scopedPermissions: [] })).toBe(false);
  expect(canRetryDrawingPublication(ruleSet, 1, stale, false, true)).toBe(false);
  expect(canRetryDrawingPublication(ruleSet, 1, stale, true, false)).toBe(false);
});


it('accepts refreshed diagnostics only for the same tenant, camera, draft and reviewed version', () => {
  const saved = { id: 'draft-a', tenantId: 'tenant-a', registryId: 'camera-a',
    audit: { updatedAt: '2026-11-02T00:00:00.000Z' } } as unknown as CameraCalibrationModel;
  expect(sameSavedDrawingDraft(saved, { ...saved, validationErrors: [error('drawing_runtime_unavailable')] })).toBe(true);
  expect(sameSavedDrawingDraft(saved, { ...saved, tenantId: 'tenant-b' })).toBe(false);
  expect(sameSavedDrawingDraft(saved, { ...saved, registryId: 'camera-b' })).toBe(false);
  expect(sameSavedDrawingDraft(saved, { ...saved, id: 'draft-b' })).toBe(false);
  expect(sameSavedDrawingDraft(saved, { ...saved, audit: { ...saved.audit, updatedAt: '2026-11-02T00:00:01.000Z' } })).toBe(false);
  expect(sameSavedDrawingDraft(saved, null)).toBe(false);
});

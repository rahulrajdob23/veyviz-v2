import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

function loadMapper() {
  return loadServiceModule('mobileReportDeliveryPresentation.ts').reportDeliveryPresentation;
}

function notification(severity) {
  return {
    id: `report-${severity}`,
    type: 'report-delivery',
    title: 'Report delivery update',
    message: 'Generic source message',
    source: 'Reports',
    resource: { resourceType: 'report-delivery', resourceId: 'delivery-1' },
    scope: { cameraId: null },
    category: 'reports',
    severity,
    read: false,
  };
}

test('withholds report handoff outcome when the notification carries no real outcome', () => {
  const reportDeliveryPresentation = loadMapper();
  for (const severity of [undefined, 'info', 'warning', 'critical']) {
    const presentation = reportDeliveryPresentation(notification(severity));
    assert.equal(presentation.lifecycle, null);
    assert.equal(presentation.title, 'Report handoff status unknown');
    assert.match(presentation.message, /no delivery outcome was provided/i);
    assert.doesNotMatch(
      `${presentation.title} ${presentation.message}`,
      /accepted|retry automatically|failed/i,
    );
  }
});

test('does not reinterpret ordinary alert notifications as report delivery', () => {
  const reportDeliveryPresentation = loadMapper();
  assert.equal(
    reportDeliveryPresentation({
      ...notification('critical'),
      type: 'alert',
      resource: { resourceType: 'alert', resourceId: 'alert-1' },
    }),
    undefined,
  );
});

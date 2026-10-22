import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/alerts/alertDetailProjection.ts');

const names = {
  camera: new Map([['camera-1', 'Main Gate']]),
  site: new Map([['site-1', 'HQ']]),
  zone: new Map([['zone-1', 'Loading Bay']]),
};

test('an alert becomes a detail model with a human tone and location', () => {
  const model = m.projectAlertDetail(names, {
    id: 'alert-1',
    title: 'Perimeter breach',
    severity: 'critical',
    cameraId: 'camera-1',
    siteId: 'site-1',
    zoneId: 'zone-1',
    occurredAt: '2026-07-26T11:00:00.000Z',
    hasPreview: true,
    hasClip: false,
  });
  assert.equal(model.title, 'Perimeter breach');
  assert.equal(model.tone, 'danger');
  assert.equal(model.toneLabel, 'Urgent');
  assert.equal(model.camera, 'Main Gate');
  assert.equal(model.site, 'HQ');
  assert.equal(model.zone, 'Loading Bay');
  assert.equal(model.hasPreview, true);
  assert.equal(model.hasClip, false);
  assert.equal(model.watchlistPersonName, null);
});

test('a watchlist match shows the person name and never a score', () => {
  const model = m.projectAlertDetail(names, {
    id: 'alert-2',
    title: 'Watchlist person seen',
    typeKey: 'watchlist_match',
    watchlistPersonName: 'A. Person',
    // A real payload would never carry these (projectedAlertSchema is
    // .strict()), but even if it did, the projection must never surface them.
    similarity: 0.94,
    similarityThreshold: 0.8,
  });
  assert.equal(model.tone, 'intel');
  assert.equal(model.toneLabel, 'Watchlist match');
  assert.equal(model.watchlistPersonName, 'A. Person');
  assert.ok(!('similarity' in model));
  assert.ok(!('matchScore' in model));
});

test('an alert with no title falls back rather than printing a machine key', () => {
  const model = m.projectAlertDetail(names, {
    id: 'alert-3',
    typeKey: 'perimeter_breach',
    severity: 'high',
  });
  assert.equal(model.title, 'Something needs review');
  assert.ok(!model.title.includes('_'));
});

test('an unresolvable location is omitted rather than shown as an identifier', () => {
  const model = m.projectAlertDetail(names, {
    id: 'alert-4',
    siteId: 'site-unknown',
    zoneId: 'zone-unknown',
    cameraId: 'camera-unknown',
  });
  assert.equal(model.site, null);
  assert.equal(model.zone, null);
  assert.equal(model.camera, null);
});

test('an alert without an identifier projects to nothing rather than an unopenable row', () => {
  assert.equal(m.projectAlertDetail(names, { severity: 'critical' }), null);
  assert.equal(m.projectAlertDetail(names, null), null);
});

test('an alert that still needs working is offered the action; one already dealt with is not', () => {
  // The server's vocabulary, captured off the wire: new | ack | closed. There
  // is no `open`, and a fixture that used one would prove nothing.
  const needsWork = m.projectAlertDetail(names, { id: 'alert-6', status: 'new' });
  assert.equal(needsWork.status, 'new');
  assert.equal(needsWork.acknowledgedAt, null);
  assert.equal(m.isAlertAcknowledged(needsWork), false);

  for (const status of ['ack', 'closed', 'acknowledged', 'resolved', 'ACK']) {
    assert.equal(
      m.isAlertAcknowledged(m.projectAlertDetail(names, { id: 'alert-7', status })),
      true,
      status,
    );
  }

  // An acknowledgement that actually happened outranks a status field that can
  // lag behind it.
  const stamped = m.projectAlertDetail(names, {
    id: 'alert-8',
    status: 'new',
    acknowledgedAt: '2026-07-26T11:30:00.000Z',
  });
  assert.equal(stamped.acknowledgedAt, '2026-07-26T11:30:00.000Z');
  assert.equal(m.isAlertAcknowledged(stamped), true);

  // An alert whose status cannot be read is never assumed to be finished.
  assert.equal(m.isAlertAcknowledged(m.projectAlertDetail(names, { id: 'alert-9' })), false);
});

// The detail screen used to paint every terminal alert "Acknowledged", whether
// staff actually reviewed it or the incident was simply closed. Those are not
// the same fact, and the wrong one was the one being claimed to the owner.
test('closed and acknowledged are the same "nothing left to do" but not the same word', () => {
  const acked = m.projectAlertDetail(names, { id: 'alert-10', status: 'ack' });
  const closed = m.projectAlertDetail(names, { id: 'alert-11', status: 'closed' });
  const open = m.projectAlertDetail(names, { id: 'alert-12', status: 'new' });
  assert.equal(m.terminalStatusLabel(acked), 'Acknowledged');
  assert.equal(m.terminalStatusLabel(closed), 'Closed');
  assert.equal(m.terminalStatusLabel(open), null);
});

// Opening a High alert and opening a Critical one produced the same screen: the
// same pill colour and the same word, "Urgent". On this tenant that is 77 alerts
// wearing the badge of the one alert that actually needed someone now. Critical
// keeps "Urgent" (pinned in the first test above); High gets its own word, which
// is what a colour-blind owner reads, and its own tone, which only reinforces it.
test('High is neither painted nor worded as Critical on the detail screen', () => {
  const critical = m.projectAlertDetail(names, { id: 'alert-c', severity: 'critical' });
  const high = m.projectAlertDetail(names, { id: 'alert-h', severity: 'high' });

  assert.equal(high.toneLabel, 'High priority');
  assert.notEqual(high.toneLabel, critical.toneLabel);
  assert.equal(high.tone, 'dangerHigh');
  assert.notEqual(high.tone, critical.tone);

  // Medium and below are untouched - this is about the top two only.
  assert.equal(
    m.projectAlertDetail(names, { id: 'alert-m', severity: 'medium' }).toneLabel,
    'Needs attention',
  );
});

test('unknown severity never claims urgency it was not given', () => {
  const model = m.projectAlertDetail(names, { id: 'alert-5' });
  assert.equal(model.tone, 'neutral');
  assert.equal(model.toneLabel, 'Alert');
});

test('English detail honors exact configured labels and carries explicit replay independently of camera names', () => {
  for (const marker of [{ testReplay: true }, { title: 'TEST REPLAY - legacy event' }, { tags: ['test-replay'] }]) {
    const model = m.projectAlertDetail(names, {
      id: 'configured-replay', title: 'Old producer title', typeKey: 'custom_operator_type',
      typeLabel: '  operator_code_01  ', cameraId: 'camera-1', ...marker,
    });
    assert.equal(model.title, 'TEST REPLAY —   operator_code_01  ');
    assert.equal(model.titleKey, undefined);
    assert.equal(model.testReplay, true);
  }
  const live = m.projectAlertDetail(names, { id: 'live', typeLabel: 'operator_code_01', cameraName: 'TEST REPLAY Camera' });
  assert.equal(live.title, 'operator_code_01');
  assert.equal(live.testReplay, false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';
const options = { cache: new Map() };
const { i18n } = loadServiceModule('../redesign-v2/i18n/translate.ts', options);
const { projectIncident } = loadServiceModule('../redesign-v2/alerts/incidentProjection.ts', options);
const { formatAlertStatusLine, humanizeAlertTitle, humanizeKey, matchesAlertSearch, projectAlert } = loadServiceModule('../redesign-v2/alerts/alertProjection.ts', options);
const names = { camera: new Map(), site: new Map(), zone: new Map() };
const codes = ['watchlist_match', 'fight', 'unattended_baggage', 'crowd_threshold_exceeded', 'ai_rule_queue_threshold', 'ai_rule_dwell_threshold', 'ai_rule_restricted_presence', 'perimeter', 'tamper', 'cameras_offline', 'video_publishing_blocked', 'intrusion', 'glass_break', 'fire', 'escalator', 'lnpr_detection', 'lpr_monitored_vehicle', 'lpr_restricted_vehicle', 'lpr_authority_flagged', 'lpr_visit_escalated'];
test('all twenty standard incident codes use localized classification, leaving distinct exact source prose and identities intact', () => {
  for (const code of codes) for (const language of ['en', 'ar']) {
    const t = i18n.getFixedT(language, 'alerts');
    const row = { incidentId: `group:${code}`, type: code, summary: '  Original custom summary  ', ruleName: 'Owner policy', detectionCount: 93 };
    const model = projectIncident(row, names, t);
    assert.equal(model.alert.title, humanizeAlertTitle(code, t));
    assert.equal(model.alert.id, row.incidentId);
    assert.deepEqual(Array.from(model.originalDetails), [row.summary, row.ruleName]);
    assert.equal(row.detectionCount, 93);
  }
});
test('unknown custom rules use unavailable names and retain exact source prose with English vocabulary search', () => {
  const en = i18n.getFixedT('en', 'alerts');
  const row = { incidentId: 'custom-7', type: 'tenant_custom_rule', summary: 'Custom English policy summary' };
  assert.equal(projectIncident(row, names, en).alert.title, 'Alert type unavailable');
  assert.deepEqual(Array.from(projectIncident(row, names, en).originalDetails), [row.summary]);
  const alert = projectAlert({ id: 'event-7', title: 'cameras_offline', typeKey: 'cameras_offline' }, names);
  assert.equal(matchesAlertSearch(alert, 'Cameras offline', en), true);
  assert.equal(matchesAlertSearch(alert, 'cameras_offline', en), false);
  assert.equal(matchesAlertSearch(alert, 'unrelated', en), false);
});

test('canonical grouped active and closed statuses localize without changing source workflow or authored prose', () => {
  for (const [language, active, closed, still] of [['en', 'Active', 'Closed', 'still image'], ['ar', 'نشط', 'مغلق', 'صورة ثابتة']]) {
    const t = i18n.getFixedT(language, 'alerts');
    for (const [status, expected] of [['active', active], ['closed', closed]]) {
      const row = { incidentId: 'group-lpr-7', type: 'lnpr_detection', incidentStatus: status, status: 'new', summary: 'Original owner note', detectionCount: 12, snapshotUrl: '/web-api/media/alerts/event-7/preview' };
      const model = projectIncident(row, names, t);
      assert.equal(model.alert.status, status);
      assert.equal(humanizeKey(model.alert.status, t), expected);
      assert.equal(formatAlertStatusLine(model.alert, t), `${expected} · ${still}`);
      assert.deepEqual(Array.from(model.originalDetails), [row.summary]);
      assert.equal(model.alert.id, row.incidentId);
      assert.equal(row.detectionCount, 12);
    }
  }
});

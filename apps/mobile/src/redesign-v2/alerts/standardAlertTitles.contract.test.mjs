import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const options = { cache: new Map() };
const { i18n } = loadServiceModule('../redesign-v2/i18n/translate.ts', options);
const projection = loadServiceModule('../redesign-v2/alerts/alertProjection.ts', options);
const { attentionFromAlert } = loadServiceModule('../redesign-v2/home/attentionRanking.ts', options);
const { projectCameraAlert } = loadServiceModule('../redesign-v2/live/cameraDetailProjection.ts', options);
const names = { camera: new Map([['camera-7', 'North Gate']]), site: new Map([['site-2', 'Warehouse']]), zone: new Map() };
const cases = [
  [
    "fight",
    "Fight detected",
    "تم رصد شجار"
  ],
  [
    "unattended_baggage",
    "Unattended baggage",
    "أمتعة متروكة دون مراقبة"
  ],
  [
    "ai_rule_queue_threshold",
    "Queue threshold exceeded",
    "تم تجاوز حد طول الطابور"
  ],
  [
    "ai_rule_dwell_threshold",
    "Dwell threshold exceeded",
    "تم تجاوز حد مدة البقاء"
  ],
  [
    "perimeter",
    "Perimeter breach",
    "اختراق المحيط"
  ],
  [
    "tamper",
    "Camera tamper",
    "عبث بالكاميرا"
  ],
  [
    "cameras_offline",
    "Cameras offline",
    "الكاميرات غير متصلة"
  ],
  [
    "video_publishing_blocked",
    "Site cannot send video",
    "لا يستطيع الموقع إرسال الفيديو"
  ],
  [
    "intrusion",
    "Intrusion",
    "تسلل"
  ],
  [
    "glass_break",
    "Glass break",
    "كسر زجاج"
  ],
  [
    "fire",
    "Fire / smoke",
    "حريق / دخان"
  ],
  [
    "escalator",
    "Escalator anomaly",
    "خلل في السلم المتحرك"
  ],
  [
    "lnpr_detection",
    "License plate detected",
    "تم رصد لوحة مركبة"
  ],
  [
    "lpr_monitored_vehicle",
    "Monitored vehicle detected",
    "تم رصد مركبة خاضعة للمراقبة"
  ],
  [
    "lpr_restricted_vehicle",
    "Restricted vehicle detected",
    "تم رصد مركبة محظورة"
  ],
  [
    "lpr_authority_flagged",
    "Vehicle flagged to authorities",
    "تم إبلاغ السلطات عن المركبة"
  ],
  [
    "lpr_visit_escalated",
    "Vehicle visit escalated",
    "تم تصعيد زيارة المركبة"
  ],
  [
    "watchlist_match",
    "Watchlist match",
    "تطابق مع قائمة المراقبة"
  ],
  [
    "crowd_threshold_exceeded",
    "Crowd threshold exceeded",
    "تم تجاوز حد الازدحام"
  ],
  [
    "ai_rule_restricted_presence",
    "Restricted zone presence",
    "تواجد في منطقة محظورة"
  ]
];

test('shipped standard event codes resolve through real EN/AR i18next without changing wire identities', () => {
  const ar = i18n.getFixedT('ar', 'alerts');
  const en = i18n.getFixedT('en', 'alerts');
  assert.equal(cases.length, 20);
  for (const [code, english, arabic] of cases) {
    assert.equal(projection.humanizeAlertTitle(code, en), english, code);
    assert.equal(projection.humanizeAlertTitle(code, ar), arabic, code);
    const row = { id: `event:${code}`, title: code, typeKey: code, status: 'new', severity: 'high', cameraId: 'camera-7', siteId: 'site-2', hasPreview: false, hasClip: false };
    const alert = projection.projectAlert(row, names);
    assert.equal(ar(alert.titleKey), arabic);
    assert.equal(alert.id, row.id);
    assert.equal(alert.cameraName, 'North Gate');
    assert.equal(alert.location, 'Warehouse');
    const home = attentionFromAlert(names, row);
    assert.equal(home.rawTitle, code);
    assert.equal(projection.humanizeAlertTitle(home.rawTitle, ar), arabic);
    assert.equal(home.target.alertId, row.id);
    const live = projectCameraAlert(row);
    assert.equal(projection.humanizeAlertTitle(live.rawTitle, ar), arabic);
    assert.equal(live.id, row.id);
  }
});

test('authored prose and unknown custom rule text retain their words', () => {
  const ar = i18n.getFixedT('ar', 'alerts');
  for (const title of ['Cameras offline', 'Watchlist match', 'Safety', 'North Gate perimeter check', '  Custom owner title  ']) {
    assert.equal(projection.humanizeAlertTitle(title, ar), title);
    assert.equal(projection.alertTitleKey(title), undefined);
  }
  assert.equal(projection.humanizeAlertTitle('tenant_custom_rule', ar), 'نوع التنبيه غير متاح');
});

test('the actual open workflow enum localizes without changing its wire value', () => {
  const ar = i18n.getFixedT('ar', 'alerts');
  assert.equal(projection.humanizeKey('open', ar), 'مفتوح');
  assert.equal(projection.humanizeKey('open', i18n.getFixedT('en', 'alerts')), 'Open');
  const row = { status: 'open', acknowledgedAt: null, hasPreview: false, hasClip: false };
  assert.ok(projection.formatAlertStatusLine(row, ar).startsWith('مفتوح · '));
  assert.equal(row.status, 'open');
});

test('configured labels preserve exact tenant text and unchanged built-ins retain the English display name', () => {
  const en = i18n.getFixedT('en', 'alerts');
  const row = { title: 'ai_rule_restricted_presence', typeKey: 'ai_rule_restricted_presence', typeLabel: 'Restricted zone presence' };
  assert.equal(projection.alertRowTitle(row, en), 'Restricted zone presence');
  for (const typeLabel of ['Custom Zone', 'zone_custom_1', 'fire']) assert.equal(projection.alertRowTitle({ ...row, typeLabel }, en), typeLabel);
});

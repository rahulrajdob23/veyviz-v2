import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const catalog = loadServiceModule('../redesign-v2/i18n/catalogs/alerts.ts');
const projection = loadServiceModule('../redesign-v2/alerts/alertProjection.ts');
const filters = loadServiceModule('../redesign-v2/alerts/alertFilters.ts');
const incidents = loadServiceModule('../redesign-v2/alerts/incidentProjection.ts');
const names = { camera: new Map(), site: new Map(), zone: new Map() };

function translator(language) {
  const dictionary = catalog[language];
  return (qualifiedKey, values = {}) => {
    const key = qualifiedKey.replace(/^alerts:/, '');
    const plural = typeof values.count === 'number' ? new Intl.PluralRules(language).select(values.count) : null;
    const value = dictionary[plural ? `${key}_${plural}` : key] ?? dictionary[key];
    assert.equal(typeof value, 'string', `missing ${language}:${key}`);
    return value.replace(/\{\{(\w+)(, number)?\}\}/g, (_, name, number) =>
      number ? new Intl.NumberFormat(language).format(values[name]) : String(values[name]));
  };
}

test('Arabic product vocabulary changes without rewriting owner names or camera identifiers', () => {
  const t = translator('ar');
  assert.equal(projection.humanizeAlertTitle('ai_rule_restricted_presence', t), 'تواجد في منطقة محظورة');
  assert.equal(projection.humanizeAlertTitle('Jordan’s gate review', t), 'Jordan’s gate review');
  for (const ownerTitle of ['Safety', 'Unavailable', 'Critical', 'Watchlist match', '  Gate review  ']) {
    assert.equal(projection.humanizeAlertTitle(ownerTitle, t), ownerTitle);
    assert.equal(projection.alertTitleKey(ownerTitle), undefined);
  }
  const held = projection.projectAlert({ id: 'event-3', title: 'ai_rule_restricted_presence' }, names);
  assert.equal(held.titleKey, 'restrictedPresence');
  assert.equal(catalog.alertText(held.titleKey, t), 'تواجد في منطقة محظورة');
  assert.equal(catalog.alertText(held.titleKey, translator('en')), 'Restricted zone presence');
  const chips = filters.buildSeverityChips({ bySeverity: [{ severity: 'high', count: 3 }], byCategory: null }, 'high', t);
  const high = chips.find(chip => chip.key === 'high');
  assert.equal(high.key, 'high');
  assert.equal(high.label, 'عالٍ');
  assert.equal(high.count, 3);
  assert.equal(high.selected, true);
  assert.equal(projection.formatAlertStatusLine({ status: 'ack', acknowledgedAt: null, hasClip: true, hasPreview: false }, t), 'تمت المراجعة · فيديو');
});

test('Arabic count forms cover zero, one, two, few, many and other independently of wire counts', () => {
  const t = translator('ar');
  const counts = [0, 1, 2, 3, 11, 100];
  const outputs = counts.map(count => t('alerts:detections', { count }));
  assert.deepEqual(outputs, ['لا عمليات رصد', 'عملية رصد واحدة', 'عمليتا رصد', '٣ عمليات رصد', '١١ عملية رصد', '١٠٠ عملية رصد']);
  for (const prefix of ['criticalNow', 'criticalEvents', 'incidentsTotal', 'detections']) {
    for (const suffix of ['zero', 'one', 'two', 'few', 'many', 'other']) {
      assert.equal(typeof catalog.ar[`${prefix}_${suffix}`], 'string');
    }
  }
  assert.equal(translator('en')('alerts:detections', { count: 1 }), '1 detection');
  assert.equal(translator('en')('alerts:detections', { count: 2 }), '2 detections');
});

test('incident projection uses the requested locale and preserves incident and evidence identities', () => {
  const row = { incidentId: 'group-7', type: 'ai_rule_restricted_presence', firstSeenAt: 1791943332000, lastSeenAt: 1791943932000 };
  const result = incidents.projectIncident(row, names, translator('ar'), 'ar-SA');
  assert.equal(result.alert.id, 'group-7');
  assert.equal(result.alert.title, 'تواجد في منطقة محظورة');
  assert.equal(result.evidenceUnknown, true);
  assert.ok(result.timeRange.includes(new Date(row.firstSeenAt).toLocaleString('ar-SA')));
  assert.ok(result.timeRange.startsWith('أول ظهور:'));
  assert.equal(projection.formatOccurredAt('invalid', translator('ar'), 'ar-SA'), 'الوقت غير معروف');
});

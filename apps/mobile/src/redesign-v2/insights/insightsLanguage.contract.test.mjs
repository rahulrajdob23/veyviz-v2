import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const cache = new Map();
const options = { cache };
const { i18n } = loadServiceModule('../redesign-v2/i18n/translate.ts', options);
const analytics = loadServiceModule('../redesign-v2/insights/analyticsProjection.ts', options);
const people = loadServiceModule('../redesign-v2/insights/operatorFactsProjection.ts', options);
const presentation = loadServiceModule('../redesign-v2/insights/insightsTranslation.ts', options);

test('Insights uses the selected app language and no independent device resolver', async () => {
  assert.equal(people.resolveInsightsLanguage, undefined);
  await i18n.changeLanguage('ar');
  assert.equal(analytics.windowLabel('7d'), '٧ أيام');
  assert.equal(people.insightsPeopleCopy('ar').peopleCounts, 'أعداد الأشخاص');
  await i18n.changeLanguage('en');
  assert.equal(analytics.windowLabel('7d'), '7 days');
});

test('explicit Arabic translator preserves metric keys, counts and UTC bucket meaning', () => {
  const tx = i18n.getFixedT('ar', 'insights');
  const section = { status: 'available', metrics: [{ key: 'totalVisits', value: 12 }], points: [{ key: '2026-07-13', values: { entries: 5, exits: 3 } }], buckets: [], cameras: [] };
  const metrics = analytics.projectVehicleActivity(section, tx, 'ar');
  assert.equal(metrics[0].key, 'totalVisits');
  assert.equal(metrics[0].label, 'الزيارات');
  assert.equal(metrics[0].value, new Intl.NumberFormat('ar-u-nu-arab').format(12));
  const trend = analytics.projectSampledMovementTrend(section, tx, 'ar');
  assert.equal(trend[0].total, 8);
  assert.equal(trend[0].label, new Intl.DateTimeFormat('ar', { weekday: 'short', timeZone: 'UTC' }).format(Date.parse('2026-07-13')));
});

test('Arabic count forms cover zero, one, two, few, many and other', () => {
  const tx = i18n.getFixedT('ar', 'insights');
  const expected = ['لا توجد لوحات فريدة', 'لوحة فريدة واحدة', 'لوحتان فريدتان', '٣ لوحات فريدة', '١١ لوحة فريدة', '١٠٠ لوحة فريدة'];
  [0, 1, 2, 3, 11, 100].forEach((count, index) => assert.equal(tx('plates.uniqueCount', { count }), expected[index]));
  assert.equal(analytics.updatedLabel('2026-07-18T10:00:00Z', new Date('2026-07-18T10:02:00Z'), tx), 'تم التحديث قبل دقيقتين');
});

test('evidence states and directions translate without exposing an arbitrary server message', () => {
  const tx = i18n.getFixedT('ar', 'insights');
  assert.equal(presentation.visitDirection('Entry', tx), 'الدخول');
  assert.equal(presentation.visitDirection('unknown', tx), 'الاتجاه غير معروف');
  assert.equal(presentation.visitEvidenceMessage('restricted', tx), 'الأدلة مقيدة بحسب دورك الحالي أو نطاق الكاميرات.');
  assert.equal(presentation.visitEvidenceMessage('missing', tx), 'لا تتوفر أدلة لهذه الزيارة.');
});

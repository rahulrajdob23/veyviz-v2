import type { DailyDetectionForecast } from './report-forecast';
import { escapeHtml } from '../utils/html';
export function forecastUnavailableText(forecast: DailyDetectionForecast, locale: string) {
  if (forecast.reason === 'aggregate_forecast_not_supported') return locale === 'ar'
    ? 'تُقيَّم التوقعات لكل موقع على حدة. اختر موقعًا للتحقق من توفر التوقعات.'
    : 'Forecasts are evaluated for one site at a time. Select a site to check forecast availability.';
  return locale === 'ar'
    ? 'التوقع غير متاح: يلزم سجل كامل موثق للمصدر واختبار مقبول.'
    : 'Forecast unavailable: complete owner history and an accepted backtest are required.';
}
export function renderDetectionForecast(
  forecast: DailyDetectionForecast | undefined,
  locale: string,
) {
  if (!forecast) return '';
  const ar = locale === 'ar',
    heading = ar ? 'توقعات عدد الرصد اليومي' : 'Daily detection forecast';
  const unavailable = forecastUnavailableText(forecast, locale);
  if (forecast.status !== 'available')
    return `<section class="panel forecast"><h3>${heading}</h3><p>${unavailable}</p></section>`;
  const number = (value: number) =>
    new Intl.NumberFormat(ar ? 'ar-EG' : 'en-US', { maximumFractionDigits: 3 }).format(value);
  const columns = ar
    ? ['اليوم', 'التوقع', 'النطاق التجريبي']
    : ['Day', 'Expected detections', 'Empirical range'];
  const description = ar
    ? 'نطاقات تجريبية وليست ضمانًا للتغطية. أربع ملاحظات اختبار لكل أفق لا تثبت تغطية بنسبة ٩٠٪.'
    : 'Empirical ranges are not guaranteed coverage. Four held-out observations per horizon cannot establish 90% coverage.';
  return `<section class="panel forecast"><h3>${heading}</h3><p>${description}</p><p>${escapeHtml(forecast.scope.sourceRevision)} · ${escapeHtml(forecast.scope.timezone)}</p><table><thead><tr>${columns.map((column) => `<th>${column}</th>`).join('')}</tr></thead><tbody>${forecast.forecast.map((row) => `<tr><td><bdi dir="ltr">${escapeHtml(row.day)}</bdi></td><td>${number(row.point)}</td><td>${number(row.lower)}–${number(row.upper)}</td></tr>`).join('')}</tbody></table><p>${ar ? 'متوسط الخطأ المطلق للاختبار' : 'Held-out mean absolute error'}: ${number(forecast.quality.candidateMae!)} ${ar ? 'رصد' : 'detections'}.</p></section>`;
}

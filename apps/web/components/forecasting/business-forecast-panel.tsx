const labels = {
  daily_customer_entries: ['Customer entries', 'دخول العملاء'],
  daily_site_peak_occupancy_estimate: ['Estimated peak site occupancy', 'تقدير ذروة الإشغال في الموقع'],
  daily_area_peak_occupancy: ['Peak area occupancy', 'ذروة الإشغال في المنطقة'],
  daily_area_entries: ['Area entries', 'الدخول إلى المنطقة'],
  daily_queue_peak_depth: ['Peak queue length', 'ذروة طول الطابور'],
} as const;

const explanations: Record<string, readonly [string, string]> = {
  unsupported_metric: ['This metric does not support a forecast.', 'هذا المقياس لا يدعم التوقعات.'],
  history_owner_unavailable: ['Verified history is unavailable.', 'السجل الموثق غير متاح.'],
  history_incomplete: ['Some of the required days have missing readings.', 'بعض الأيام المطلوبة تفتقر إلى قراءات.'],
  insufficient_history: ['The forecast needs 84 completed days of history.', 'يتطلب التوقع سجلاً يغطي ٨٤ يوماً مكتملة.'],
  history_stale: ['Verified history does not reach the most recent completed day.', 'السجل الموثق لا يصل إلى آخر يوم مكتمل.'],
  partial_current_day: ['Only completed days qualify for the forecast.', 'يستخدم التوقع الأيام المكتملة فقط.'],
  backtest_not_accepted: ['The forecast did not match the historical benchmarks.', 'لم يجتز التوقع المقارنة مع المعايير التاريخية.'],
  held_out_coverage_failed: ['Some days had no test readings within the predicted range.', 'بعض الأيام لم تقع أي قراءة اختبار فيها ضمن النطاق المتوقع.'],
};

export type BusinessForecastPanelData = {
  status: 'available' | 'unavailable';
  reason?: string;
  scope: { metric: keyof typeof labels; unit: 'entries' | 'people'; timezone: string; localHour?: number };
  history?: ReadonlyArray<{ day: string; value: number }>;
  forecast: ReadonlyArray<{ horizon: number; day: string; point: number; lower: number; upper: number }>;
  heldOutCoverage: ReadonlyArray<{ horizon: number; covered: number; total: number }>;
};

export function BusinessForecastPanel({
  forecast, locale,
}: { forecast: BusinessForecastPanelData; locale: string }) {
  const ar = locale.startsWith('ar');
  const lang = ar ? 1 : 0;
  const metricLabel = Object.prototype.hasOwnProperty.call(labels, forecast.scope.metric)
    ? labels[forecast.scope.metric][lang] : undefined;
  const titleText = ar ? 'التوقعات' : 'Forecast';
  const heading = metricLabel ? metricLabel + ' · ' + titleText : titleText;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const unit = forecast.scope.unit === 'entries' ? (ar ? 'دخول' : 'entries') : (ar ? 'أشخاص' : 'people');
  const clock = (hour: number) => String(hour).padStart(2, '0') + ':00';
  const explanation = forecast.reason && explanations[forecast.reason]?.[lang];
  const points = metricLabel && forecast.status === 'available' ? forecast.forecast : [];
  const rangeCoverage = new Map(forecast.heldOutCoverage.map(row => [row.horizon, row]));
  const history = forecast.history?.slice(-7) ?? [];
  const highest = points.reduce<(typeof points)[number] | undefined>(
    (peak, point) => !peak || point.point > peak.point ? point : peak, undefined,
  );
  const reviewPeak = highest && highest.lower > 0 && points.some(point => point.upper < highest.lower);

  return (
    <section aria-label={heading} className="space-y-4 rounded-lg border p-4">
      <div>
        <h2 className="font-semibold">{heading}</h2>
        <p className="text-sm text-muted-foreground">
          {forecast.scope.timezone}
          {forecast.scope.localHour !== undefined ? (
            <> · <bdi dir="ltr">{clock(forecast.scope.localHour)}–{clock((forecast.scope.localHour + 1) % 24)}</bdi></>
          ) : null}
        </p>
      </div>

      {history.length ? (
        <details className="text-sm">
          <summary>{ar ? 'آخر سبعة أيام من القراءات' : 'Last seven days of readings'}</summary>
          <ul>
            {history.map(row => (
              <li key={row.day}>
                <time dateTime={row.day}><bdi dir="ltr">{row.day}</bdi></time> · {number.format(row.value)} {unit}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {!points.length ? (
        <p>{explanation || (ar ? 'لا تتوفر توقعات لهذا النطاق.' : 'No forecast is available for this scope.')}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {ar ? 'النطاق مبني على اختبارات سابقة ولا يضمن القيم المستقبلية.' : 'The range comes from past tests. Future readings may fall outside it.'}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <caption className="sr-only">{heading}</caption>
              <thead><tr>
                <th scope="col" className="text-start">{ar ? 'اليوم' : 'Day'}</th>
                <th scope="col" className="text-start">{ar ? 'المتوقع' : 'Expected'} ({unit})</th>
                <th scope="col" className="text-start">{ar ? 'النطاق' : 'Range'} ({unit})</th>
                <th scope="col" className="text-start">{ar ? 'الاختبارات ضمن النطاق' : 'Past tests in range'}</th>
              </tr></thead>
              <tbody>{points.map(point => {
                const test = rangeCoverage.get(point.horizon);
                return (
                  <tr key={point.day}>
                    <th scope="row" className="text-start"><time dateTime={point.day}><bdi dir="ltr">{point.day}</bdi></time></th>
                    <td>{number.format(point.point)}</td>
                    <td>{number.format(point.lower)}–{number.format(point.upper)}</td>
                    <td>{test ? number.format(test.covered) + '/' + number.format(test.total) : '–'}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          {reviewPeak ? (
            <p className="text-sm">
              {ar ? 'راجع القدرة التشغيلية لليوم الأعلى توقعاً' : 'Review capacity for the highest forecast day'} ·{' '}
              <time dateTime={highest.day}><bdi dir="ltr">{highest.day}</bdi></time>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

import { renderToStaticMarkup } from 'react-dom/server';
import { BusinessForecastPanel, type BusinessForecastPanelData } from './business-forecast-panel';

const forecast: BusinessForecastPanelData = {
  status: 'available',
  scope: { metric: 'daily_queue_peak_depth', unit: 'people', timezone: 'Asia/Kolkata', localHour: 17 },
  history: [{ day: '2026-03-25', value: 0 }],
  forecast: [
    { horizon: 1, day: '2026-03-26', point: 2, lower: 1, upper: 3 },
    { horizon: 2, day: '2026-03-27', point: 9, lower: 7, upper: 11 },
  ],
  heldOutCoverage: [{ horizon: 1, covered: 4, total: 4 }, { horizon: 2, covered: 3, total: 4 }],
};

it('shows the queue unit, history, empirical range, supported high day and test coverage', () => {
  const view = renderToStaticMarkup(<BusinessForecastPanel forecast={forecast} locale="en" />);
  expect(view).toContain('Peak queue length');
  expect(view).toContain('17:00–18:00');
  expect(view).toContain('0 people');
  expect(view).toContain('7–11');
  expect(view).toContain('3/4');
  expect(view).toContain('Review capacity for the highest forecast day');
});

it('suppresses predicted rows and recommendations for unavailable history', () => {
  const view = renderToStaticMarkup(<BusinessForecastPanel forecast={{
    ...forecast, status: 'unavailable', reason: 'history_incomplete',
  }} locale="en" />);
  expect(view).toContain('Some of the required days have missing readings.');
  expect(view).not.toContain('<table');
  expect(view).not.toContain('Review capacity');
});

it('explains an unsupported owner metric without rendering a prediction', () => {
  const view = renderToStaticMarkup(<BusinessForecastPanel forecast={{
    ...forecast, status: 'unavailable', reason: 'unsupported_metric',
    scope: { ...forecast.scope, metric: 'future_metric' as BusinessForecastPanelData['scope']['metric'] },
  }} locale="en" />);
  expect(view).toContain('This metric does not support a forecast.');
  expect(view).not.toContain('<table');
});

it('does not recommend staffing when forecast ranges overlap', () => {
  const view = renderToStaticMarkup(<BusinessForecastPanel forecast={{
    ...forecast,
    forecast: forecast.forecast.map(point => ({ ...point, lower: 1, upper: 11 })),
  }} locale="en" />);
  expect(view).toContain('Peak queue length');
  expect(view).not.toContain('Review capacity');
});

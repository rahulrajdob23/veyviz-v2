import { formatReportReviewNumber } from './report-review-values';

describe('report review values', () => {
  it('shows missing mall estimates as unavailable in both supported languages', () => {
    expect(formatReportReviewNumber(undefined, 'Unavailable')).toBe('Unavailable');
    expect(formatReportReviewNumber(null, 'غير متاح')).toBe('غير متاح');
  });

  it('keeps an observed zero distinct from a missing estimate', () => {
    expect(formatReportReviewNumber(0, 'Unavailable')).toBe('0');
  });
});

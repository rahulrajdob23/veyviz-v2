import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Reports support details boundary', () => {
  it('keeps request and report identifiers inside Support Details', () => {
    const source = readFileSync(join(__dirname, '../app/[locale]/reports/page.tsx'), 'utf8');
    const formEnd = source.indexOf('</form>');
    const supportDetails = source.indexOf("{t('supportDetails')}</summary>");
    const requestId = source.indexOf("{t('requestId')}");
    const reportReference = source.indexOf("{t('reportReference')}");

    expect(formEnd).toBeGreaterThan(0);
    expect(supportDetails).toBeGreaterThan(formEnd);
    expect(requestId).toBeGreaterThan(supportDetails);
    expect(reportReference).toBeGreaterThan(supportDetails);
    expect(source).not.toContain('{responseText');
  });

  it('does not expose raw report payloads on customer report screens', () => {
    const reportsSource = readFileSync(join(__dirname, '../app/[locale]/reports/page.tsx'), 'utf8');
    const reviewSource = readFileSync(
      join(__dirname, '../app/[locale]/reports/template/page.tsx'),
      'utf8',
    );

    expect(reportsSource).not.toContain('{responseText');
    expect(reviewSource).not.toContain('JSON.stringify(data');
  });
});

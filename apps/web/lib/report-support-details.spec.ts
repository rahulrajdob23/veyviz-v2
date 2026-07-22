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
  });
});

import { readIncidentPeriod } from './incident-period';

describe('fixed incident URL period', () => {
  it('waits for native search-parameter hydration without selecting a default period', () => {
    expect(readIncidentPeriod(null)).toEqual({ status: 'pending' });
    expect(readIncidentPeriod(new URLSearchParams('from=1000&to=35000'))).toEqual({ status: 'fixed', period: { from: 1000, to: 35000 } });
  });
  it('keeps the preset only when both bounds are absent', () => {
    expect(readIncidentPeriod(new URLSearchParams('siteId=site-a'))).toEqual({ status: 'default' });
  });
  it('retains exact literal bounds and ignores unrelated selectors', () => {
    expect(readIncidentPeriod(new URLSearchParams('from=1000&to=35000&siteId=site-a'))).toEqual({ status: 'fixed', period: { from: 1000, to: 35000 } });
    expect(readIncidentPeriod(new URLSearchParams('from=0&to=0'))).toEqual({ status: 'fixed', period: { from: 0, to: 0 } });
  });
  it.each(['from=1', 'to=2', 'from=&to=2', 'from=1&to=', 'from=1&from=1&to=2', 'from=1&to=2&to=2', 'from=2&to=1', 'from=1.1&to=2', 'from=NaN&to=2', 'from=1&to=Infinity', 'from=1&to=8640000000000001', 'from=1e3&to=2000'])('rejects %s without choosing a default period', (query) => {
    expect(readIncidentPeriod(new URLSearchParams(query))).toEqual({ status: 'invalid' });
  });
});

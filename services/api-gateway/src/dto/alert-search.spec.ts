import { AlertsListQuerySchema } from './common';
describe('grouped alert search public query boundary', () => {
  it('decodes the same aliases while preserving query, place and detection-time criteria', () => {
    const parsed = AlertsListQuerySchema.parse({ view: 'incidents', projection: 'summary', query: 'تم رصد تسلل', searchTypeAliases: 'intrusion_detected,intrusion_detected', cameraId: 'camera-a', siteId: 'site-a', from: '100', to: '200', timeBasis: 'detection_event_time' });
    expect(parsed).toEqual(expect.objectContaining({ query: 'تم رصد تسلل', searchTypeAliases: ['intrusion_detected'], cameraId: 'camera-a', siteId: 'site-a', from: 100, to: 200, timeBasis: 'detection_event_time' }));
  });
  it.each([{ searchTypeAliases: 'intrusion' }, { query: ' ', searchTypeAliases: 'intrusion' }, { query: 'word', searchTypeAliases: 'unknown' }, { query: 'word', searchTypeAliases: Array(26).fill('intrusion').join(',') }, { query: 'word', searchTypeAliases: ['intrusion', 'fight'] }])('rejects orphan, unknown, repeated HTTP and unbounded aliases (%j)', query => {
    expect(AlertsListQuerySchema.safeParse(query).success).toBe(false);
  });
});

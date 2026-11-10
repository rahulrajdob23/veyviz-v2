import { AiInboxStore } from './ai-inbox.store';

describe('photo retry predecessor fence', () => {
  function setup(subject = 'subject-a', status = 'failed') {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('SELECT * FROM forensics_ai_jobs')) return { rows: [{ job_id: 'job-a', request_json: { binding: { subjectRef: 'subject-a' } } }] };
      if (sql.includes('SELECT subject_ref')) return { rows: [{ subject_ref: subject, internal_status: status }] };
      return { rows: [] };
    });
    const db = { transaction: async (run: (client: unknown) => unknown) => run({ query }) };
    return { owner: new AiInboxStore(db as never), query };
  }
  it('locks and cancels all predecessor jobs before retry', async () => {
    const h = setup(); await h.owner.fencePhotoRetryJobs('tenant-a', 'search-a', 'subject-a');
    const sql = h.query.mock.calls.map(([value]) => value);
    expect(sql[0]).toContain('pg_advisory_xact_lock');
    expect(sql.find(value => value.includes('SELECT * FROM forensics_ai_jobs'))).not.toContain('SKIP LOCKED');
    expect(sql.some(value => value.includes("SET status='cancelled'"))).toBe(true);
  });
  it('rejects a changed subject or active predecessor without cancelling jobs', async () => {
    for (const [subject, status] of [['other', 'failed'], ['subject-a', 'running']]) {
      const h = setup(subject, status);
      await expect(h.owner.fencePhotoRetryJobs('tenant-a', 'search-a', 'subject-a')).rejects.toThrow('predecessor changed');
      expect(h.query.mock.calls.some(([value]) => value.includes("SET status='cancelled'"))).toBe(false);
    }
  });
});

import { Pool } from 'pg';

/** This guard authorizes only the ephemeral Cloud fixture, never an application database. */
export async function openForensicsCloudFixture(): Promise<Pool> {
  const value = process.env.FORENSICS_TEST_POSTGRES_URL;
  const buildId = process.env.BUILD_ID ?? '';
  if (!value || process.env.RECORDINGS_CLOUD_FIXTURE !== '1' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(buildId))
    throw new Error('Forensics requires the job-owned Cloud PostgreSQL fixture');
  const url = new URL(value), database = `veyviz_e1_test_${buildId.replace(/-/g, '').toLowerCase()}`;
  if (url.protocol !== 'postgresql:' || url.hostname !== 'recording-test-postgres' || url.port !== '5432' ||
      url.pathname !== `/${database}` || url.search || url.hash)
    throw new Error('Forensics Cloud PostgreSQL fixture identity is invalid');
  const pool = new Pool({ connectionString: value, max: 1 });
  try {
    const identity = await pool.query<{ db: string; build_id: string; kind: string }>(
      'SELECT current_database() AS db,build_id,kind FROM public.veyviz_cloud_fixture');
    if (identity.rows.length !== 1 || identity.rows[0].db !== database || identity.rows[0].build_id !== buildId ||
        identity.rows[0].kind !== 'recordings-r3-forensics') throw new Error('Forensics Cloud PostgreSQL marker mismatch');
    return pool;
  } catch (error) { await pool.end(); throw error; }
}

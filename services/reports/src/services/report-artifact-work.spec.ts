import { ReportArtifactWork } from './report-artifact-work';

function gate() {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  return { waiting, release };
}

describe('capacity-one report printer admission', () => {
  it('joins same-run callers, queues different runs and keeps tenants separate', async () => {
    const queue = new ReportArtifactWork();
    const first = gate();
    let active = 0;
    let prints = 0;
    const print = async (receipt: string) => {
      if (++active > 1) throw new Error('printer 429');
      prints++;
      if (receipt === 'original') await first.waiting;
      active--;
      return receipt;
    };
    const original = queue.run('tenant-a', 'run-a', () => print('original'));
    const duplicate = queue.run('tenant-a', 'run-a', () => print('must-not-render'));
    const otherRun = queue.run('tenant-a', 'run-b', () => print('other-run'));
    const otherTenant = queue.run('tenant-b', 'run-a', () => print('other-tenant'));
    expect(duplicate).toBe(original);
    await Promise.resolve();
    expect(prints).toBe(1);
    first.release();
    expect(await Promise.all([original, duplicate, otherRun, otherTenant]))
      .toEqual(['original', 'original', 'other-run', 'other-tenant']);
    expect(prints).toBe(3);
  });

  it('releases failed work so a later request can recover', async () => {
    const queue = new ReportArtifactWork();
    const failed = queue.run('tenant', 'run', async () => { throw new Error('printer failed'); });
    await expect(failed).rejects.toThrow('printer failed');
    expect(await queue.run('tenant', 'run', async () => 'recovered receipt')).toBe('recovered receipt');
  });

  it('bounds pending work, expires only waiting work and never starts an expired print', async () => {
    jest.useFakeTimers();
    try {
      const queue = new ReportArtifactWork(1, 100);
      const first = gate();
      const active = queue.run('tenant', 'active', async () => { await first.waiting; return 'active'; });
      const expiredPrint = jest.fn(async () => 'must-not-print');
      const pending = queue.run('tenant', 'pending', expiredPrint);
      const pendingAssertion = expect(pending).rejects.toThrow('wait expired');
      await expect(queue.run('tenant', 'overflow', async () => 'overflow')).rejects.toThrow('queue is full');
      jest.advanceTimersByTime(100);
      await pendingAssertion;
      first.release();
      await active;
      expect(expiredPrint).not.toHaveBeenCalled();
      expect(await queue.run('tenant', 'pending', async () => 'retried')).toBe('retried');
    } finally {
      jest.useRealTimers();
    }
  });
});

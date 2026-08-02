import { runBoundedPass } from './bounded-pass';

describe('runBoundedPass', () => {
  it('never runs more than the ceiling at once', async () => {
    let running = 0;
    let peak = 0;
    await runBoundedPass(
      [1, 2, 3, 4, 5, 6, 7, 8],
      async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
      },
      { concurrency: 3, timeoutMs: 1000 },
      () => undefined,
    );

    expect(peak).toBe(3);
  });

  it('runs every item even when one never settles', async () => {
    // The whole point: a watcher that walked its tenants serially and unbounded
    // let one hung RPC silence every tenant behind it.
    const done: string[] = [];
    const errors: string[] = [];
    await runBoundedPass(
      ['slow', 'b', 'c'],
      async (item) => {
        if (item === 'slow') return new Promise<void>(() => undefined);
        done.push(item);
      },
      { concurrency: 1, timeoutMs: 20 },
      (item) => errors.push(item),
    );

    expect(done).toEqual(['b', 'c']);
    expect(errors).toEqual(['slow']);
  });

  it('reports a failure without stopping the pass', async () => {
    const done: string[] = [];
    const errors: unknown[] = [];
    await runBoundedPass(
      ['a', 'boom', 'c'],
      async (item) => {
        if (item === 'boom') throw new Error('alerts service hiccup');
        done.push(item);
      },
      { concurrency: 1, timeoutMs: 1000 },
      (_item, error) => errors.push(error),
    );

    expect(done).toEqual(['a', 'c']);
    expect(errors).toHaveLength(1);
  });
});

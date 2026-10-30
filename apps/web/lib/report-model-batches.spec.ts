import { reportModelBatches, selectAllReportBatches } from './report-model-batches';

const catalogue = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`F-${i}`, `Verified fact ${i}`]));
const countTokens = (batch: Record<string, string>) => 100 + Object.keys(batch).length * 400;

it('processes every fact beyond the old 64-fact cutoff and reduces complete batch results', async () => {
  const supplied = new Set<string>();
  const generated = jest.fn(async (batch: Record<string, string>) => {
    Object.keys(batch).forEach(id => supplied.add(id));
    return JSON.stringify({ factIds: [Object.keys(batch)[0]] });
  });
  const receipt = await selectAllReportBatches(catalogue, countTokens, generated);
  expect([...supplied]).toEqual(Object.keys(catalogue));
  expect(receipt.processedFactIds).toEqual(Object.keys(catalogue));
  expect(receipt.factIds.length).toBeLessThanOrEqual(4);
  expect(receipt.batchCount).toBeGreaterThan(reportModelBatches(catalogue, countTokens).length);
  expect(receipt.inputTokens).toBeGreaterThan(0);
});

it('ranks equal batch ranks in authoritative order, independent of output object iteration', async () => {
  const facts = { A: 'a', B: 'b', C: 'c', D: 'd' };
  const result = await selectAllReportBatches(facts, batch => Object.keys(batch).length * 1000,
    async batch => JSON.stringify({ factIds: Object.keys(batch).reverse() }));
  expect(result.factIds).toEqual(['B', 'D', 'A', 'C']);
});

it('fails the entire selection when a later batch fails or invents an ID', async () => {
  for (const invalid of [false, true]) {
    let calls = 0;
    await expect(selectAllReportBatches(catalogue, countTokens, async batch => {
      if (++calls === 3) {
        if (invalid) return '{"factIds":["outside-batch"]}';
        throw new Error('device lost');
      }
      return JSON.stringify({ factIds: [Object.keys(batch)[0]] });
    })).rejects.toThrow();
    expect(calls).toBe(3);
  }
});

it('refuses oversized indivisible facts and unbounded work without sending partial evidence', () => {
  expect(() => reportModelBatches({ A: 'long fact' }, () => 2049)).toThrow('context budget');
  expect(() => reportModelBatches(catalogue, batch => Object.keys(batch).length * 1500)).toThrow('Batch budget');
});

it('refuses a reduction that never reduces instead of looping or clipping IDs', async () => {
  const facts = Object.fromEntries(Object.entries(catalogue).slice(0, 20));
  await expect(selectAllReportBatches(facts, countTokens, async batch => JSON.stringify({ factIds: Object.keys(batch) })))
    .rejects.toThrow('could not reduce');
});

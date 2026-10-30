import { isReportFactCatalogue, parseReportFactSelection } from './report-browser-quality';

export const REPORT_INPUT_TOKEN_BUDGET = 2_048;
export const REPORT_MAX_BATCHES = 64;

/** Whole facts stay together; an oversized fact fails rather than silently losing evidence. */
export function reportModelBatches(catalogue: Record<string, string>, countTokens: (batch: Record<string, string>) => number) {
  if (!isReportFactCatalogue(catalogue)) throw new Error('Invalid catalogue');
  const batches: Record<string, string>[] = [];
  let current: Record<string, string> = {};
  for (const [id, sentence] of Object.entries(catalogue)) {
    if (countTokens({ [id]: sentence }) > REPORT_INPUT_TOKEN_BUDGET) throw new Error('A fact exceeds the context budget');
    const next = { ...current, [id]: sentence };
    if (countTokens(next) > REPORT_INPUT_TOKEN_BUDGET) { batches.push(current); current = { [id]: sentence }; }
    else current = next;
  }
  if (Object.keys(current).length) batches.push(current);
  if (!batches.length || batches.length > REPORT_MAX_BATCHES) throw new Error('Batch budget exceeded');
  return batches;
}

export async function selectAllReportBatches(catalogue: Record<string, string>,
  countTokens: (batch: Record<string, string>) => number,
  generate: (batch: Record<string, string>, index: number) => Promise<string>) {
  const originalBatches = reportModelBatches(catalogue, countTokens);
  let batchCount = 0;
  let inputTokens = 0;
  const order = new Map(Object.keys(catalogue).map((id, index) => [id, index]));
  const run = async (batches: Record<string, string>[]) => {
    const ranks = new Map<string, number>();
    for (const batch of batches) {
      if (++batchCount > REPORT_MAX_BATCHES) throw new Error('Inference batch budget exceeded');
      inputTokens += countTokens(batch);
      const ids = parseReportFactSelection(await generate(batch, batchCount), batch);
      if (!ids) throw new Error('Model returned unsupported facts');
      ids.forEach((id, rank) => ranks.set(id, Math.min(rank, ranks.get(id) ?? Infinity)));
    }
    return [...ranks.keys()].sort((a, b) => ranks.get(a)! - ranks.get(b)! || order.get(a)! - order.get(b)!);
  };
  let selected = await run(originalBatches);
  while (selected.length > 4) {
    const candidates = Object.fromEntries(selected.map(id => [id, catalogue[id]]));
    const next = await run(reportModelBatches(candidates, countTokens));
    if (next.length >= selected.length) throw new Error('Model could not reduce the findings within budget');
    selected = next;
  }
  return { factIds: selected, processedFactIds: Object.keys(catalogue), batchCount, inputTokens,
    maxContextTokens: REPORT_INPUT_TOKEN_BUDGET };
}

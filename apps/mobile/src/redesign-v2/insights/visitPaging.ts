export function visitPageHasMore(meta: Record<string, unknown> | undefined, page: number, count: number, limit = 50): boolean {
  if (meta?.completeness === 'partial') return true;
  if (typeof meta?.hasMore === 'boolean') return meta.hasMore;
  if (typeof meta?.total === 'number' && Number.isFinite(meta.total)) return page * limit < meta.total;
  return meta?.completeness === 'partial' || meta?.completeness === 'unknown' || count >= limit;
}

export function mergeVisitPages<T extends { id: string }>(pages: Map<number, T[]>): T[] {
  const unique = new Map<string, T>();
  for (const page of Array.from(pages.keys()).sort((a, b) => a - b)) {
    for (const row of pages.get(page) ?? []) if (!unique.has(row.id)) unique.set(row.id, row);
  }
  return Array.from(unique.values());
}

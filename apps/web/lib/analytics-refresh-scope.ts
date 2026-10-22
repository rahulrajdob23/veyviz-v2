export type AnalyticsRefreshCursor = {
  requestId: number;
  selectionKey: string | null;
};

export type AnalyticsRefreshToken = {
  requestId: number;
  selectionKey: string;
  selectionChanged: boolean;
};

export function buildAnalyticsFloorOptions(agents: Array<{ id: string; name?: string }>) {
  return [
    { value: 'All Floors', label: 'All Floors' },
    ...agents.map((agent) => ({ value: agent.id, label: agent.name ?? agent.id })),
  ];
}

export function beginAnalyticsRefresh(
  cursor: AnalyticsRefreshCursor,
  selection: { agentId?: string; range: string },
): AnalyticsRefreshToken {
  const selectionKey = `${selection.agentId ?? 'all'}:${selection.range.toLowerCase()}`;
  const token = {
    requestId: cursor.requestId + 1,
    selectionKey,
    selectionChanged: cursor.selectionKey !== selectionKey,
  };
  cursor.requestId = token.requestId;
  cursor.selectionKey = selectionKey;
  return token;
}

export function isCurrentAnalyticsRefresh(
  cursor: AnalyticsRefreshCursor,
  token: AnalyticsRefreshToken,
) {
  return cursor.requestId === token.requestId && cursor.selectionKey === token.selectionKey;
}

export async function settleAnalyticsRefresh<T>(
  cursor: AnalyticsRefreshCursor,
  token: AnalyticsRefreshToken,
  load: () => Promise<T>,
  handlers: { success: (value: T) => void; error: (error: unknown) => void; finally: () => void },
) {
  try {
    const value = await load();
    if (isCurrentAnalyticsRefresh(cursor, token)) handlers.success(value);
  } catch (error) {
    if (isCurrentAnalyticsRefresh(cursor, token)) handlers.error(error);
  } finally {
    if (isCurrentAnalyticsRefresh(cursor, token)) handlers.finally();
  }
}

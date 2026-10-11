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

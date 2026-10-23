import {
  flushReportRecipientsQueue,
  getReportRecipientsQueue,
  getReportRecipientsSnapshot,
  queueReportRecipientsUpdate,
  setReportRecipientsSnapshot,
} from './report-recipients';

const mockSnapshots = new Map<string, unknown>();
const mockQueue = new Map<string, { id: string; kind: string; scope: string; payload: unknown }>();
jest.mock('@/lib/pwa/indexed-db', () => ({
  getKv: jest.fn(async (key: string) => mockSnapshots.get(key)),
  setKv: jest.fn(async (key: string, value: unknown) => mockSnapshots.set(key, value)),
  deleteKv: jest.fn(async (key: string) => mockSnapshots.delete(key)),
  listQueueRecords: jest.fn(async (kind: string, scope: string) =>
    [...mockQueue.values()].filter(row => row.kind === kind && row.scope === scope)),
  putQueueRecord: jest.fn(async (row: { id: string; kind: string; scope: string; payload: unknown }) => mockQueue.set(row.id, row)),
  removeQueueRecord: jest.fn(async (id: string) => mockQueue.delete(id)),
}));

describe('Report recipient offline site assignments', () => {
  beforeEach(() => { mockSnapshots.clear(); mockQueue.clear(); });

  it('preserves known display assignments on an emails-only write without replaying stale grants', async () => {
    await setReportRecipientsSnapshot('tenant-a', { emails: ['ops@example.com'], pending: false,
      scope: 'tenant-a', source: 'server', updatedAt: 1,
      recipientSites: [{ email: 'ops@example.com', siteIds: ['site-a'] }] });
    await queueReportRecipientsUpdate('tenant-a', ['ops@example.com', 'new@example.com']);
    expect((await getReportRecipientsSnapshot('tenant-a'))?.recipientSites).toEqual([
      { email: 'ops@example.com', siteIds: ['site-a'] },
    ]);
    expect((await getReportRecipientsQueue('tenant-a'))[0].payload).toEqual({
      emails: ['ops@example.com', 'new@example.com'],
    });
  });

  it('coalesces an explicit site change with later email edits, removing deleted recipients only', async () => {
    await queueReportRecipientsUpdate('tenant-a', ['ops@example.com', 'removed@example.com'], [
      { email: 'ops@example.com', siteIds: ['site-b'] },
      { email: 'removed@example.com', siteIds: ['site-a'] },
    ]);
    await queueReportRecipientsUpdate('tenant-b', ['other@example.com'], [
      { email: 'other@example.com', siteIds: ['site-other'] },
    ]);
    await queueReportRecipientsUpdate('tenant-a', ['ops@example.com', 'new@example.com']);
    const rows = await getReportRecipientsQueue('tenant-a');
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toEqual({ emails: ['ops@example.com', 'new@example.com'],
      recipientSites: [{ email: 'ops@example.com', siteIds: ['site-b'] }] });
    expect(await getReportRecipientsQueue('tenant-b')).toHaveLength(1);
  });

  it('replays explicit assignments and accepts an authoritative empty reply without restoring queued addresses', async () => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
      navigator: { onLine: true }, dispatchEvent: () => true,
    } });
    const fetchMock = jest.fn(async (_url: string | URL | Request, _init?: RequestInit) => ({ ok: true, json: async () => ({ emails: [],
      delivery: { email: { enabled: false, recipientSites: [] } } }) }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      await queueReportRecipientsUpdate('tenant-a', ['ops@example.com'], [
        { email: 'ops@example.com', siteIds: ['site-a'] },
      ]);
      expect(await flushReportRecipientsQueue('tenant-a')).toEqual({ failed: 0, flushed: 1 });
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({
        emails: ['ops@example.com'], delivery: { email: {
          recipientSites: [{ email: 'ops@example.com', siteIds: ['site-a'] }],
        } },
      });
      expect((await getReportRecipientsSnapshot('tenant-a'))?.emails).toEqual([]);
      expect((await getReportRecipientsSnapshot('tenant-a'))?.recipientSites).toEqual([]);
      expect(await getReportRecipientsQueue('tenant-a')).toHaveLength(0);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
});

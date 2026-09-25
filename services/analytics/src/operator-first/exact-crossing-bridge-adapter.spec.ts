import {
  ExactCrossingBridgeAdapter,
  type ExactCrossingAdapterConfig,
} from './exact-crossing-bridge-adapter';
import type { ExactCrossingLedger } from './exact-crossing-ledger';
import type { MongoCrossingProgressStore } from '../operator-facts/crossing-progress.store';

it('maps authenticated v2 AI footfall data and heartbeat progress into one durable batch', async () => {
  const sourceStream = 'tenant:tenant:publisher:publisher:analytics:footfall';
  const config = {
    contractVersion: 2,
    maxItemsPerMessage: 10,
    limits: { maxIdentityBytes: 256 },
    assignments: [
      {
        tenantId: 'tenant',
        publisherId: 'publisher',
        publisherGeneration: 'boot-1',
        sourceStream,
        canonicalCameraId: 'camera',
        itemKey: '0',
        boundaryId: 'door',
        allowedContractVersions: [2],
      },
    ],
  } as ExactCrossingAdapterConfig;
  const accepted: unknown[] = [];
  const ledger = {
    acceptBatch: jest.fn(
      async (rows: unknown, withProgress: (session: object) => Promise<void>) => {
        accepted.push(rows);
        await withProgress({});
      },
    ),
  } as unknown as ExactCrossingLedger;
  const progress = {
    validate: jest.fn(),
    accept: jest.fn(),
  } as unknown as MongoCrossingProgressStore;
  const adapter = Reflect.construct(ExactCrossingBridgeAdapter, [
    ledger,
    config,
    progress,
  ]) as ExactCrossingBridgeAdapter;
  const observedAt = '2026-09-25T10:00:01.000Z';
  const payload = {
    kind: 'footfall_data',
    ts: Date.parse(observedAt),
    data: [
      {
        line_entrance_id: 0,
        name: 'Exterior',
        in: 0,
        out: 0,
        sourceEventId: 'observation-1',
        observationSequence: 1,
        progress: {
          processedFrom: '2026-09-25T10:00:00.000Z',
          completeThrough: '2026-09-25T10:00:02.000Z',
          unknownIntervals: [],
        },
      },
    ],
  };
  const stamps = [
    'publisher_id',
    'publisher',
    'publisher_generation',
    'boot-1',
    'source_stream',
    sourceStream,
    'source_message_id',
    '1000-1',
  ];
  await adapter.acceptFootfallItems(
    stamps,
    { tenantId: 'tenant', canonicalCameraId: 'camera', siteId: 'site' },
    payload.data,
    payload.ts,
  );
  expect(accepted[0]).toMatchObject([
    {
      event: {
        tenantId: 'tenant',
        cameraId: 'camera',
        boundaryId: 'door',
        observedAt,
        entryDelta: 0,
        exitDelta: 0,
        contractVersion: 2,
      },
    },
  ]);
  expect(progress.accept).toHaveBeenCalledWith(
    expect.objectContaining({ tenantId: 'tenant' }),
    expect.objectContaining({ observedAt, entryDelta: 0, exitDelta: 0 }),
    expect.objectContaining({ observationSequence: 1, progress: payload.data[0].progress }),
    expect.anything(),
    'site',
  );
});

import { AlertsWatchlistProjectionDispatcher } from './alerts-watchlist-projection-dispatcher';

describe('AlertsWatchlistProjectionDispatcher', () => {
  const now = new Date('2026-07-20T00:00:00.000Z');
  const row = {
    _id: 'row-1',
    tenantId: 'tenant-a',
    eventType: 'alerts.watchlist.match.requested.v2',
    aggregateId: 'alert-1',
    attemptCount: 1,
    maxAttempts: 8,
    claimToken: 'claim-1',
    payload: {
      alertId: 'alert-1',
      watchlistPersonId: 'person-1',
      cameraResourceId: 'camera-1',
      occurredAt: now.toISOString(),
      matchScore: 0.8,
      thresholdApplied: 0.6,
      thresholdSource: 'person',
      decision: 'matched',
      profileRevision: 4,
      evidenceState: 'still',
    },
  };
  function outbox() {
    return {
      recoverStaleClaimsByEventType: jest.fn(),
      claimDueByEventType: jest.fn(async(type:string):Promise<Array<Record<string,unknown>>>=>type==='alerts.watchlist.match.requested.v2'?[row]:[]),
      markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      publishWatchlistMatchWithReceipt: jest.fn().mockResolvedValue({modifiedCount:1}),
      recordWatchlistReceipt: jest.fn().mockResolvedValue({modifiedCount:1}),
      deferClaim:jest.fn().mockResolvedValue({modifiedCount:1}),
      markFailed: jest.fn(),
    };
  }

  it('delivers a publication only through a fresh authenticated owner receipt and defers unavailable source',async()=>{
    const store=outbox(),publication={...row,eventType:'alerts.watchlist.classification.publication.pending.v1',aggregateId:'occurrence'};
    store.claimDueByEventType.mockImplementation(async(type:string)=>type===publication.eventType?[publication]:[]);
    const classification=row.payload,receipt={owner:'issued'},read=jest.fn().mockResolvedValue(receipt),publish=jest.fn().mockResolvedValue({status:'captured'});
    Object.assign(store,{watchlistPublicationClassification:jest.fn().mockResolvedValue(classification)});
    const dispatcher=new AlertsWatchlistProjectionDispatcher(store as never,{readMatchedReceipt:read} as never,{publishWatchlistClassification:publish} as never);
    expect(await dispatcher.dispatchDue(now)).toMatchObject({claimedCount:1,publishedCount:1,failedCount:0});
    expect(read).toHaveBeenCalledWith('tenant-a',classification);expect(publish).toHaveBeenCalledWith(publication,receipt);expect(store.markFailed).not.toHaveBeenCalled();
    publish.mockRejectedValueOnce(new Error('held'));expect(await dispatcher.dispatchDue(now)).toMatchObject({claimedCount:1,publishedCount:0,failedCount:1});expect(store.deferClaim).toHaveBeenCalledWith(publication,now);
  });

  it('publishes only after a valid idempotent downstream acknowledgement', async () => {
    const store = outbox();
    const watchlist = {
      ingestAlertMatch: jest.fn().mockResolvedValue({
        accepted: true,
        sourceAlertId: 'alert-1',
        projectionStatus: 'already_projected',
      }),
    };
    const dispatcher = new AlertsWatchlistProjectionDispatcher(
      store as never,
      watchlist as never,
    );
    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 1,
      failedCount: 0,
    });
    expect(store.publishWatchlistMatchWithReceipt).toHaveBeenCalledWith(row, now);
    expect(store.markPublished).not.toHaveBeenCalled();
  });

  it('requeues an outage through the durable outbox without leaking its detail', async () => {
    const store = outbox();
    const watchlist = {
      ingestAlertMatch: jest
        .fn()
        .mockRejectedValue(new Error('secret transport detail')),
    };
    const dispatcher = new AlertsWatchlistProjectionDispatcher(
      store as never,
      watchlist as never,
    );
    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 0,
      failedCount: 1,
    });
    expect(store.markFailed).toHaveBeenCalledWith(
      row,
      expect.objectContaining({ message: 'watchlist_projection_failed' }),
      now,
    );
    expect(JSON.stringify(store.markFailed.mock.calls)).not.toContain(
      'secret transport detail',
    );
  });
  it('leaves below-threshold ACK on the original delivery path',async()=>{
    const store=outbox(),below={...row,payload:{...row.payload,matchScore:0.2,decision:'below_threshold'}};
    store.claimDueByEventType.mockImplementation(async(type:string)=>type==='alerts.watchlist.match.requested.v2'?[below]:[]);
    const dispatcher=new AlertsWatchlistProjectionDispatcher(store as never,{ingestAlertMatch:jest.fn().mockResolvedValue({accepted:true,sourceAlertId:'alert-1'})} as never);
    expect((await dispatcher.dispatchDue(now)).publishedCount).toBe(1);
    expect(store.markPublished).toHaveBeenCalledWith(below,now);expect(store.publishWatchlistMatchWithReceipt).not.toHaveBeenCalled();
  });
  it('keeps indeterminate and legacy V1 on their existing ACK path',async()=>{
    const indeterminate={...row,payload:{...row.payload,matchScore:null,thresholdApplied:null,thresholdSource:'unknown',decision:'indeterminate'}};
    const legacy={...row,eventType:'alerts.watchlist.match.requested.v1',payload:{alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-1',occurredAt:now.toISOString(),similarity:0.8,evidenceState:'still'}};
    for(const selected of [indeterminate,legacy]){const store=outbox();store.claimDueByEventType.mockImplementation(async(type:string)=>type===selected.eventType?[selected]:[]);
      const dispatcher=new AlertsWatchlistProjectionDispatcher(store as never,{ingestAlertMatch:jest.fn().mockResolvedValue({accepted:true,sourceAlertId:'alert-1'})} as never);
      expect((await dispatcher.dispatchDue(now)).publishedCount).toBe(1);expect(store.markPublished).toHaveBeenCalledWith(selected,now);expect(store.publishWatchlistMatchWithReceipt).not.toHaveBeenCalled();}
  });
  it('consumes a separate receipt obligation and retains a failed read without replaying the original ACK',async()=>{
    const pending={...row,eventType:'alerts.watchlist.receipt.pending.v1',payload:{classification:row.payload,bodyHash:'a'.repeat(64)}};
    const store=outbox();store.claimDueByEventType.mockImplementation(async(type:string)=>type===pending.eventType?[pending]:[]);
    const readMatchedReceipt=jest.fn().mockResolvedValue({version:1});const watchlist={readMatchedReceipt,ingestAlertMatch:jest.fn()};
    const dispatcher=new AlertsWatchlistProjectionDispatcher(store as never,watchlist as never);
    expect((await dispatcher.dispatchDue(now)).publishedCount).toBe(1);expect(store.recordWatchlistReceipt).toHaveBeenCalledWith(pending,{version:1},now);expect(watchlist.ingestAlertMatch).not.toHaveBeenCalled();
    readMatchedReceipt.mockRejectedValueOnce(new Error('private owner detail'));store.recordWatchlistReceipt.mockClear();
    expect((await dispatcher.dispatchDue(now)).failedCount).toBe(1);expect(store.recordWatchlistReceipt).not.toHaveBeenCalled();expect(store.deferClaim).toHaveBeenCalledWith(pending,now);
  });
  it('does not re-claim overflow receipt obligations as legacy ingest work',async()=>{
    const store=outbox(),pending=Array.from({length:3},(_,i)=>({...row,_id:`receipt-${i}`,eventType:'alerts.watchlist.receipt.pending.v1',payload:{classification:row.payload,bodyHash:'a'.repeat(64)}}));
    store.claimDueByEventType.mockImplementation(async(type:string)=>type==='alerts.watchlist.receipt.pending.v1'?pending.splice(0,2):[]);
    const watchlist={readMatchedReceipt:jest.fn().mockRejectedValue(new Error('owner unavailable')),ingestAlertMatch:jest.fn()};
    const dispatcher=new AlertsWatchlistProjectionDispatcher(store as never,watchlist as never);Reflect.set(dispatcher,'batchSize',()=>2);
    expect(await dispatcher.dispatchDue(now)).toEqual({claimedCount:2,publishedCount:0,failedCount:2});
    expect(pending).toHaveLength(1);expect(watchlist.readMatchedReceipt).toHaveBeenCalledTimes(2);expect(store.deferClaim).toHaveBeenCalledTimes(2);
    expect(watchlist.ingestAlertMatch).not.toHaveBeenCalled();expect(store.markFailed).not.toHaveBeenCalled();
    expect(store.claimDueByEventType.mock.calls.filter(call=>call[0]==='alerts.watchlist.receipt.pending.v1')).toHaveLength(1);
  });
});

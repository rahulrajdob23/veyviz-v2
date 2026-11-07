import { buildInternalServiceTlsOptions,WatchlistEventsService,isIssuedWatchlistReceipt } from './watchlist-events.service';
import {of} from 'rxjs';
import {watchlistClassificationHash,watchlistClassificationOccurrenceId} from '../workflow/watchlist-match-projection.event';

describe('WatchlistEventsService TLS config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('lets the watchlist service-specific TLS flag override global internal TLS', () => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
    process.env.WATCHLIST_SERVICE_TLS_ENABLED = 'false';

    expect(buildInternalServiceTlsOptions('watchlist-service')).toBeUndefined();
  });

  it('falls back to global internal TLS when no watchlist-specific flag exists', () => {
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    delete process.env.WATCHLIST_SERVICE_TLS_ENABLED;
    delete process.env.WATCHLIST_TLS_ENABLED;

    expect(buildInternalServiceTlsOptions('watchlist-service')).toBeUndefined();
  });
});

it('reads an authenticated owner receipt only for the exact tenant, camera and classification',async()=>{
 const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';
 try{const event={alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-1',occurredAt:'2026-07-20T00:00:00.000Z',matchScore:0.8,thresholdApplied:0.6,thresholdSource:'person',decision:'matched',evidenceState:'still'};
 const hash=watchlistClassificationHash('tenant-a',event),receipt={version:1,kind:'watchlist.classification.receipt.v1',tenantId:'tenant-a',classification:event,bodyHash:hash};
 let response:unknown=receipt;const send=jest.fn(()=>of(response));const service=new WatchlistEventsService();Reflect.set(service,'client',{send});
 await expect(service.readMatchedReceipt('tenant-a',event)).resolves.toEqual(receipt);
 expect(send).toHaveBeenCalledWith({cmd:'watchlist.match.receipt.read.v1'},expect.objectContaining({tenantId:'tenant-a',body:{alertId:'alert-1',cameraResourceId:'camera-1',expectedHash:hash}}));
 for(const bad of [{...receipt,tenantId:'tenant-b'},{...receipt,classification:{...event,cameraResourceId:'camera-b'}},{...receipt,bodyHash:'f'.repeat(64)},null]){
  response=bad;await expect(service.readMatchedReceipt('tenant-a',event)).rejects.toThrow('watchlist_receipt_unavailable');response=receipt;
  await expect(service.readMatchedReceipt('tenant-a',event)).resolves.toEqual(receipt);
 }
 const paired={...receipt,classificationOccurrenceId:watchlistClassificationOccurrenceId('tenant-a','alert-1',hash),classificationRecordedAt:'2026-07-20T00:01:00.000Z',timeAuthority:'watchlist_server_wall_unverified'};response=paired;
 const issued=await service.readMatchedReceipt('tenant-a',event);expect(isIssuedWatchlistReceipt(issued,'tenant-a',hash)).toBe(true);expect(isIssuedWatchlistReceipt({...issued},'tenant-a',hash)).toBe(false);
 Reflect.set(issued,'classificationRecordedAt','2026-07-20T00:02:00.000Z');expect(isIssuedWatchlistReceipt(issued,'tenant-a',hash)).toBe(false);
 response={...paired,classificationOccurrenceId:'foreign'};await expect(service.readMatchedReceipt('tenant-a',event)).rejects.toThrow('watchlist_receipt_unavailable');
 }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
});

import {WatchlistDomainService} from './watchlist.service';

describe('Watchlist local machine receipt boundary',()=>{
 it('requires the real internal token before forwarding the exact parsed tenant and scope',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.INTERNAL_SERVICE_TOKEN='receipt-test-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const read=jest.fn().mockResolvedValue(null),service=Object.create(WatchlistDomainService.prototype) as WatchlistDomainService;
  Reflect.set(service,'watchlist',{readMatchReceipt:read});
  const body={alertId:'alert-a',cameraResourceId:'camera-a',expectedHash:'a'.repeat(64)};
  try{
   await expect(service.readMatchReceipt({tenantId:'tenant-a',internalToken:'wrong',body})).rejects.toThrow('invalid internal token');
   expect(read).not.toHaveBeenCalled();
   await expect(service.readMatchReceipt({tenantId:'tenant-a',internalToken:'receipt-test-token',body})).resolves.toBeNull();
   expect(read).toHaveBeenCalledWith('tenant-a',body);
   await expect(service.readMatchReceipt({tenantId:'tenant-a',internalToken:'receipt-test-token',body:{...body,extra:true}})).rejects.toThrow();
   expect(read).toHaveBeenCalledTimes(1);
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
 });
});

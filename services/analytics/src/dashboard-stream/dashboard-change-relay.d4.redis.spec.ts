import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { CHECKPOINT_BINDINGS } from './dashboard-change-relay';

const uri=process.env.D4_REDIS_TEST_URL??process.env.D2_REDIS_TEST_URL;
(uri?describe:describe.skip)('REAL Redis D4 committed binding checkpoint (isolated keys; no live relay)',()=>{
  let redis:Redis;
  const prefix=`d4-relay:${randomUUID()}`,keys=[`${prefix}:lease`,`${prefix}:stream`,`${prefix}:token`];
  const row=(id:string)=>({changeId:`change-${id}`,tenantId:'tenant-a',siteId:'site-a',cameraId:'camera-a',
    perimeterId:`measurement-v2:camera-a:${id}`,sourceEventId:'packed-source',observedAt:'2026-11-02T10:00:00.000Z'});
  const checkpoint=(rows:unknown[],owner='owner-a')=>redis.eval(CHECKPOINT_BINDINGS,3,...keys,owner,'epoch-a','mongo-token',JSON.stringify(rows));
  beforeAll(async()=>{redis=new Redis(uri!,{maxRetriesPerRequest:1});await redis.ping();});
  beforeEach(async()=>{await redis.del(...keys);await redis.set(keys[0],'owner-a');});
  afterAll(async()=>{if(redis){await redis.del(...keys);await redis.quit();}});

  it('publishes all scoped bindings before the single resume token and supports stable replay invalidations',async()=>{
    const rows=[row('queue'),row('crowd')];
    expect(await checkpoint(rows)).toBe(1);
    const retained=await redis.xrange(keys[1],'-','+');
    expect(retained).toHaveLength(2);
    expect(retained.map(([,fields])=>Object.fromEntries(Array.from({length:fields.length/2},(_,i)=>[fields[i*2],fields[i*2+1]]))))
      .toEqual(rows.map(item=>({...item,epoch:'epoch-a',section:'areas'})));
    expect(await redis.get(keys[2])).toBe('mongo-token');
    await checkpoint(rows);
    expect((await redis.xrange(keys[1],'-','+')).map(([,fields])=>fields[fields.indexOf('changeId')+1]))
      .toEqual(['change-queue','change-crowd','change-queue','change-crowd']);
  });

  it('validates the last sibling and both destination types before any checkpoint writes; a foreign lease has no effect',async()=>{
    await expect(checkpoint([row('queue'),{...row('crowd'),cameraId:''}])).rejects.toThrow('identity unavailable');
    expect(await redis.exists(keys[1],keys[2])).toBe(0);
    await redis.set(keys[2],'previous-token');await redis.set(keys[1],'wrong-type');
    await expect(checkpoint([row('queue')])).rejects.toThrow('key type unavailable');
    expect(await redis.get(keys[1])).toBe('wrong-type');expect(await redis.get(keys[2])).toBe('previous-token');
    await redis.del(keys[1]);
    expect(await checkpoint([row('queue')],'foreign-owner')).toBe(0);
    expect(await redis.exists(keys[1])).toBe(0);expect(await redis.get(keys[2])).toBe('previous-token');
  });
});

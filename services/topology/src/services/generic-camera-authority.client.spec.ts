import {of} from 'rxjs';
import {GenericCameraAuthorityClient} from './generic-camera-authority.client';

describe('generic camera authority exact authenticated transport',()=>{
  const before={token:process.env.INTERNAL_SERVICE_TOKEN,file:process.env.INTERNAL_SERVICE_TOKEN_FILE};
  const block={version:1 as const,tenantId:'tenant',commandId:'command',requestHash:'a'.repeat(64),cohortDigest:'b'.repeat(64),members:[{registryId:'camera',generation:1}]};
  const ack={...block,members:[{registryId:'camera',requestedGeneration:1,generation:1,state:'blocked',result:'accepted'}]};
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='camera-client-fixture';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(()=>{
    if(before.token===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=before.token;
    if(before.file===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=before.file;
  });
  function fixture(result:unknown){const client=new GenericCameraAuthorityClient(),transport={send:jest.fn(()=>of(result)),close:jest.fn()};
    Reflect.set(client,'client',transport);return {client,transport};}
  it('carries the server credential and validates the complete acknowledgement identity',async()=>{
    const f=fixture(ack);expect(await f.client.block(block)).toEqual(ack);
    expect(f.transport.send).toHaveBeenCalledWith({cmd:'alerts.generic-camera-authority.block.v1'},{...block,internalToken:'camera-client-fixture'});
    await expect(fixture({...ack,tenantId:'foreign'}).client.block(block)).rejects.toThrow('ack_mismatch');
    await expect(fixture({...ack,members:[]}).client.block(block)).rejects.toThrow('ack_mismatch');
    await expect(fixture({...ack,members:[{...ack.members[0],requestedGeneration:2,generation:2}]}).client.block(block)).rejects.toThrow('ack_mismatch');
  });
  it('rejects malformed or foreign purge evidence and never turns unavailable evidence into permission',async()=>{
    expect(await fixture({version:1,tenantId:'tenant',generation:2,purgedAt:1234}).client.purgeState('tenant'))
      .toEqual({version:1,tenantId:'tenant',generation:2,purgedAt:1234});
    await expect(fixture({version:1,tenantId:'foreign',generation:2,purgedAt:1234}).client.purgeState('tenant')).rejects.toThrow('purge_scope_mismatch');
    await expect(fixture({version:1,tenantId:'tenant',generation:2}).client.purgeState('tenant')).rejects.toThrow();
  });
});

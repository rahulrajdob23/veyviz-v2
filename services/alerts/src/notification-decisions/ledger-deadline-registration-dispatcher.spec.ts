import { LedgerDeadlineRegistrationDispatcher } from './ledger-deadline-registration-dispatcher';
describe('Ledger receipt registration polling',()=>{
 const old=process.env.I3_LEDGER_PATH_QUALIFIED;
 afterAll(()=>{if(old===undefined)delete process.env.I3_LEDGER_PATH_QUALIFIED;else process.env.I3_LEDGER_PATH_QUALIFIED=old;});
 it('does not inspect or claim held work when the gate or owner capability is absent',async()=>{
  const rows={collection:{indexes:jest.fn()},find:jest.fn()},connection={model:()=>rows};
  process.env.I3_LEDGER_PATH_QUALIFIED='false';const disabled=new LedgerDeadlineRegistrationDispatcher(connection as never,{} as never,{} as never);
  disabled.onModuleInit();expect(await disabled.tick()).toBe(false);disabled.onModuleDestroy();
  process.env.I3_LEDGER_PATH_QUALIFIED='true';const noOwner=new LedgerDeadlineRegistrationDispatcher(connection as never,undefined,undefined);
  noOwner.onModuleInit();expect(await noOwner.tick()).toBe(false);noOwner.onModuleDestroy();
  expect(rows.collection.indexes).not.toHaveBeenCalled();expect(rows.find).not.toHaveBeenCalled();
 });
 it('fails closed before polling when the admitted pending index is missing',async()=>{
  const rows={collection:{indexes:jest.fn(async()=>[])},find:jest.fn()},connection={model:()=>rows};
  process.env.I3_LEDGER_PATH_QUALIFIED='true';const worker=new LedgerDeadlineRegistrationDispatcher(connection as never,{} as never,{} as never);
  await expect(worker.tick()).rejects.toThrow('ledger_registration_unavailable');expect(rows.find).not.toHaveBeenCalled();
 });
});

import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import {
  ExactCrossingLedger,
  type CrossingInput,
  type CrossingWriterAccess,
} from '../operator-first/exact-crossing-ledger';
import { MongoCrossingProgressStore, type CrossingProgressInput } from './crossing-progress.store';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const mongoSuite = uri ? describe : describe.skip;

mongoSuite('crossing progress and exact ledger (isolated local Mongo)', () => {
  const databaseName = `operator_first_progress_test_${randomUUID().replace(/-/g, '')}`;
  const siteId = 'test-site';
  const access: CrossingWriterAccess = {
    tenantId: 'test-tenant',
    publisherId: 'test-publisher',
    activeProducerGeneration: 'boot-1',
    cameraId: 'entrance-camera',
    boundaryId: 'exterior-line',
    allowedContractVersions: [2],
  };
  const assignments = [{ cameraId: access.cameraId, boundaryId: access.boundaryId }];
  const limits = {
    maxIdentityBytes: 256,
    maxAssignments: 10,
    maxRangeMs: 60_000,
    maxPageSize: 10,
    maxAggregateEvents: 100,
    queryTimeoutMs: 3000,
  };
  const start = '2026-09-25T10:00:00.000Z';
  const time = (second: number) => `2026-09-25T10:00:0${second}.000Z`;
  const range = (through: string) => ({
    tenantId: access.tenantId,
    assignments,
    fromInclusive: start,
    toExclusive: through,
  });
  const event = (sequence: number, entryDelta: number, exitDelta: number): CrossingInput => ({
    tenantId: access.tenantId,
    publisherId: access.publisherId,
    producerGeneration: access.activeProducerGeneration,
    contractVersion: 2,
    eventFamily: 'crossing',
    sourceEventId: `observation-${sequence}`,
    cameraId: access.cameraId,
    boundaryId: access.boundaryId,
    observedAt: time(sequence),
    entryDelta,
    exitDelta,
  });
  const progress = (sequence: number): CrossingProgressInput => ({
    observationSequence: sequence,
    progress: { processedFrom: start, completeThrough: time(sequence + 1), unknownIntervals: [] },
  });
  let connection: Connection | undefined;
  let ledger: ExactCrossingLedger;
  let store: MongoCrossingProgressStore;

  beforeAll(async () => {
    const target = new URL(uri!);
    if (
      target.protocol !== 'mongodb:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    )
      throw new Error('Mongo proof requires an explicit loopback Mongo URI');
    connection = await createConnection(uri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
      monitorCommands: true,
    }).asPromise();
    ledger = ExactCrossingLedger.fromConnection(connection, databaseName, limits);
    await ledger.ensureQueryIndex();
    await connection.db!.createCollection('operator_first_crossing_progress');
    store = MongoCrossingProgressStore.fromConnection(connection, databaseName, ledger, limits);
    await store.verifyReadiness();
  }, 15000);

  afterAll(async () => {
    if (!connection) return;
    try {
      if (
        connection.db?.databaseName === databaseName &&
        /^operator_first_progress_test_[a-f0-9]{32}$/.test(databaseName)
      )
        await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });

  it('commits counts, ignores replay, and recovers a provisional out-of-order observation', async () => {
    const deliver = (sequence: number, entries: number, exits: number) => {
      const crossing = event(sequence, entries, exits);
      return ledger.acceptBatch([{ access, event: crossing }], (session) =>
        store.accept(access, crossing, progress(sequence), session, siteId),
      );
    };
    const reader = { tenantId: access.tenantId, allowedAssignments: assignments };
    const estimateAt = async (second: number) => {
      const through = time(second + 1);
      const verified = await store.read(access, range(through), siteId);
      if (!verified) return null;
      const totals = await ledger.totals(reader, range(through));
      return 10 + totals.entryCrossings - totals.exitCrossings;
    };

    await deliver(1, 3, 0);
    expect(await estimateAt(1)).toBe(13);
    await deliver(2, 0, 1);
    expect(await estimateAt(2)).toBe(12);
    await deliver(3, 0, 0);
    expect(await estimateAt(3)).toBe(12);
    expect(await store.latest(access, siteId)).toBe(time(4));
    expect(await ledger.totals(reader, range(time(4)))).toEqual({
      acceptedEvents: 2,
      entryCrossings: 3,
      exitCrossings: 1,
    });

    await deliver(1, 3, 0);
    await deliver(2, 0, 1);
    await deliver(3, 0, 0);
    expect(await estimateAt(3)).toBe(12);
    await deliver(5, 1, 0);
    expect(await store.latest(access, siteId)).toBeNull();
    expect(await estimateAt(5)).toBeNull();
    const old = event(4, 1, 0);
    old.observedAt = '2026-09-25T10:00:02.500Z';
    await expect(
      ledger.acceptBatch([{ access, event: old }], (session) =>
        store.accept(access, old, progress(4), session, siteId),
      ),
    ).rejects.toThrow();
    expect(await ledger.totals(reader, range(time(6)))).toEqual({
      acceptedEvents: 3,
      entryCrossings: 4,
      exitCrossings: 1,
    });
    await deliver(4, 0, 0);
    expect(await estimateAt(5)).toBe(13);
    expect(await ledger.totals(reader, range(time(6)))).toEqual({
      acceptedEvents: 3,
      entryCrossings: 4,
      exitCrossings: 1,
    });
    expect(await store.latest(access, siteId)).toBe(time(6));
  }, 30000);

  it('verifies1800 durable observations in batch500 while preserving gaps, zero conflicts and receipt integrity', async () => {
    const batchLimits={...limits,maxAggregateEvents:2000,maxRangeMs:86_400_000};
    const batchAccess={...access,activeProducerGeneration:'bulk-1800'};
    const batchLedger=ExactCrossingLedger.fromConnection(connection!,databaseName,batchLimits);
    const batchStore=MongoCrossingProgressStore.fromConnection(connection!,databaseName,batchLedger,batchLimits);
    const base=Date.parse('2026-09-26T10:00:00.000Z'),at=(sequence:number)=>new Date(base+sequence*1000).toISOString();
    const crossing=(sequence:number):CrossingInput=>({...event(1,sequence%5===0?0:1,0),producerGeneration:batchAccess.activeProducerGeneration,sourceEventId:`bulk-observation-${sequence}`,observedAt:at(sequence)});
    const lost={fromInclusive:at(900),toExclusive:at(901)};
    for(let offset=1;offset<=1800;offset+=10){
      const inputs=Array.from({length:10},(_,index)=>({access:batchAccess,event:crossing(offset+index)}));
      await batchLedger.acceptBatch(inputs,async(session)=>{
        for(let index=0;index<inputs.length;index++){
          const sequence=offset+index;
          await batchStore.accept(batchAccess,inputs[index].event,{observationSequence:sequence,progress:{processedFrom:at(0),completeThrough:at(sequence+1),unknownIntervals:sequence>=901?[lost]:[]}},session,siteId);
        }
      });
    }
    const finds:number[]=[],client=connection!.getClient();
    let progressScans=0;
    const observe=(command:any)=>{
      if(command.command.find==='operator_first_crossing_progress')progressScans++;
      if(command.command.find==='operator_first_exact_crossings')finds.push(command.command.filter?._id?.$in?.length??0);
    };
    const single=jest.spyOn(batchLedger,'readReceipt'),zeroSingle=jest.spyOn(batchLedger,'assertNoCrossing');
    const requestStore=batchStore.forRead();
    client.on('commandStarted',observe);
    const started=performance.now();
    let elapsedMs:number;
    try{
      expect(await requestStore.latest(batchAccess,siteId)).toBe(at(1801));
      elapsedMs=performance.now()-started;
      expect(await requestStore.read(batchAccess,{fromInclusive:at(901),toExclusive:at(1801)},siteId))
        .toMatchObject({observationSequence:1800});
      expect(await requestStore.times(batchAccess,siteId,{fromInclusive:at(901),toExclusive:at(1801)}))
        .toContain(at(1801));
    }finally{client.off('commandStarted',observe);}
    expect(progressScans).toBe(1);
    expect(finds).toEqual([500,500,500,300]);
    expect(single).not.toHaveBeenCalled();expect(zeroSingle).not.toHaveBeenCalled();expect(elapsedMs).toBeLessThan(5000);
    const suffix={fromInclusive:at(901),toExclusive:at(1801)};
    expect(await batchStore.read(batchAccess,suffix,siteId)).toMatchObject({observationSequence:1800});
    expect(await batchStore.read(batchAccess,{fromInclusive:at(0),toExclusive:at(1801)},siteId)).toBeNull();
    const recorded=await batchStore.recorded(batchAccess,{fromInclusive:at(0),toExclusive:at(1801)},siteId);
    expect(recorded).toMatchObject({complete:false,observationSequence:1800});
    expect(recorded!.records).toHaveLength(1800);
    expect(recorded!.records.reduce((sum,row)=>sum+row.entryDelta,0)).toBe(1440);
    expect(recorded!.records.some(row=>row.entryDelta===0&&row.exitDelta===0)).toBe(true);
    expect(await batchStore.recorded(batchAccess,suffix,'foreign-site')).toBeNull();
    expect(await batchStore.read(batchAccess,suffix,'foreign-site')).toBeNull();
    expect(await batchStore.latest({...batchAccess,tenantId:'foreign-tenant'},siteId)).toBeNull();
    expect(await batchStore.latest({...batchAccess,activeProducerGeneration:'foreign-generation'},siteId)).toBeNull();
    const collection=connection!.db!.collection('operator_first_exact_crossings');
    const identity=(sequence:number)=>({tenantId:batchAccess.tenantId,publisherId:batchAccess.publisherId,producerGeneration:batchAccess.activeProducerGeneration,sourceEventId:crossing(sequence).sourceEventId});
    await batchLedger.accept(batchAccess,{...crossing(1005),entryDelta:1});
    expect(await requestStore.read(batchAccess,suffix,siteId)).toBeNull();
    await expect(batchStore.latest(batchAccess,siteId)).rejects.toMatchObject({code:'content_conflict'});
    await collection.deleteOne(identity(1005));
    const saved=await collection.findOne(identity(1001));expect(saved).not.toBeNull();
    await collection.updateOne(identity(1001),{$set:{contentDigest:'f'.repeat(64)}});
    await expect(batchStore.latest(batchAccess,siteId)).rejects.toMatchObject({code:'content_conflict'});
    await collection.replaceOne(identity(1001),saved!);
    await collection.deleteOne(identity(1001));
    expect(await batchStore.latest(batchAccess,siteId)).toBeNull();
    console.log(JSON.stringify({kind:'isolated-crossing-bulk-verification',observations:1800,progressScans,receiptFinds:finds.length,maximumBatch:Math.max(...finds),elapsedMs:Math.round(elapsedMs),stagingDatabaseConnection:false}));
  },120000);
});

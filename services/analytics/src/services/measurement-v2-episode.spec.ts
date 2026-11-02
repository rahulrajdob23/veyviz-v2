import {ruleScheduleActive,firstScheduleEnd,episodeCloseIntent,episodeOutboxRow} from './measurement-v2-episode';
import {validateMeasurementProjection} from './measurement-config-projection.service';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
const rule=()=>validateMeasurementProjection('tenant-a',projectionFixture()).rules[0];
it('carries registry scope through close intents and logical outbox event identity',()=>{
  const episode={tenantId:'tenant-a',registryId:'registry-a',ruleId:'same-rule',episodeId:'same-episode'};
  const payload=episodeCloseIntent(episode,Date.parse('2026-10-05T01:00:00Z'),'condition_cleared');
  expect(payload).toMatchObject(episode);
  const a=episodeOutboxRow('close',payload,'registry-a',2);
  const b=episodeOutboxRow('close',{...payload,registryId:'registry-b'},'registry-b',2);
  expect(a.idempotencyKey).not.toBe(b.idempotencyKey);
  expect(a.idempotencyKey).toBe(episodeOutboxRow('close',payload,'registry-a',2).idempotencyKey);
});
it('uses inclusive start/exclusive end and no interval for equal endpoints',()=>{
  const r=rule();r.schedule={mode:'windows',timezone:'UTC',windows:[{days:['mon'],startMinuteOfDay:60,endMinuteOfDay:120}]};
  expect(ruleScheduleActive(r,Date.parse('2026-10-05T00:59:59Z'))).toBe(false);
  expect(ruleScheduleActive(r,Date.parse('2026-10-05T01:00:00Z'))).toBe(true);
  expect(ruleScheduleActive(r,Date.parse('2026-10-05T02:00:00Z'))).toBe(false);
  expect(firstScheduleEnd(r,Date.parse('2026-10-05T01:59:30Z'),Date.parse('2026-10-05T02:05:00Z'))).toBe(Date.parse('2026-10-05T02:00:00Z'));
  r.schedule.windows[0].endMinuteOfDay=60;expect(ruleScheduleActive(r,Date.parse('2026-10-05T01:00:00Z'))).toBe(false);
});
it('overnight interval belongs to start weekday and respects timezone across midnight',()=>{
  const r=rule();r.schedule={mode:'windows',timezone:'Asia/Kolkata',windows:[{days:['mon'],startMinuteOfDay:23*60,endMinuteOfDay:60}]};
  expect(ruleScheduleActive(r,Date.parse('2026-10-05T17:30:00Z'))).toBe(true);
  expect(ruleScheduleActive(r,Date.parse('2026-10-05T19:00:00Z'))).toBe(true);
  expect(ruleScheduleActive(r,Date.parse('2026-10-05T19:30:00Z'))).toBe(false);
  expect(ruleScheduleActive(r,Date.parse('2026-10-06T17:30:00Z'))).toBe(false);
});
it('overlapping windows close only at the union end and a missed schedule end cannot survive restart into next window',()=>{
  const r=rule();r.schedule={mode:'windows',timezone:'UTC',windows:[{days:['mon','tue'],startMinuteOfDay:60,endMinuteOfDay:120},{days:['mon','tue'],startMinuteOfDay:90,endMinuteOfDay:150}]};
  expect(firstScheduleEnd(r,Date.parse('2026-10-05T01:40:00Z'),Date.parse('2026-10-06T01:40:00Z'))).toBe(Date.parse('2026-10-05T02:30:00Z'));
});

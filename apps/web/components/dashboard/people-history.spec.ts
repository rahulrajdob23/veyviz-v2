import { buildPeopleHistory, selectPeopleHistoryReading } from './people-history';
import type { RecordedCrossingActivity } from '@/lib/recorded-crossing-activity';

const utc = (time: string) => Date.parse(`2026-11-20T${time}:00Z`);

it('uses the actual tapped time instead of the nearest chart tick', () => {
  const first = { ts: utc('08:30'), value: 24, crossings: { start: utc('08:00'), end: utc('09:00'), entries: 7, exits: 3 } };
  const zero = { ts: utc('10:30'), value: null, crossings: { start: utc('10:00'), end: utc('11:00'), entries: 0, exits: 0 } };
  const data = [first, zero];
  const click = (time: string) => ({ at: utc(time), nearStart: utc(time) - 60000, nearEnd: utc(time) + 60000 });
  expect(selectPeopleHistoryReading(data, first, click('09:00'))).toEqual({ occupancy: null, crossings: undefined });
  expect(selectPeopleHistoryReading(data, first, click('10:00'))).toEqual({ occupancy: null, crossings: zero.crossings });
  expect(selectPeopleHistoryReading(data, first, click('08:30'))).toEqual({
    occupancy: { ts: utc('08:30'), value: 24 },
    crossings: first.crossings,
  });
});

it('plots independently recorded occupancies and crossings and leaves missing intervals blank', () => {
  const recorded: RecordedCrossingActivity = {
    responseVersion: 'analytics.recorded-crossings.v1', tenantId: 'demo', siteId: 'site',
    fromInclusive: '2026-11-20T08:00:00Z', toExclusive: '2026-11-20T11:00:00Z',
    observedAt: '2026-11-20T11:00:00Z', timezone: 'UTC', coverage: 'partial', status: 'available',
    entries: 7, exits: 3,
    buckets: [
      { fromInclusive: '2026-11-20T08:00:00Z', toExclusive: '2026-11-20T09:00:00Z', label: '08:00', entries: 7, exits: 3 },
      { fromInclusive: '2026-11-20T10:00:00Z', toExclusive: '2026-11-20T11:00:00Z', label: '10:00', entries: 0, exits: 0 },
    ],
  };
  expect(buildPeopleHistory([{ ts: utc('08:30'), value: 24 }, { ts: utc('09:30'), value: null }],
    recorded, { data: [{ _id: 9, entries: 99, exits: 99 }], sampledThrough: utc('11:10') }, utc('08:00'), utc('11:30'))).toEqual([
    { ts: utc('08:30'), value: 24, crossings: { start: utc('08:00'), end: utc('09:00'), entries: 7, exits: 3 } },
    { ts: utc('09:30'), value: null },
    { ts: utc('10:30'), value: null, crossings: { start: utc('10:00'), end: utc('11:00'), entries: 0, exits: 0 } },
  ]);
});

it('places dated sampled counts on their UTC hours and leaves an unobserved direction empty', () => {
  const data = [
    { _id: 7, entries: 12, exits: 1 },
    { _id: 8, entries: null, exits: 0 },
    { _id: 10, entries: 5, exits: 2 },
    { _id: 11, entries: 99, exits: 99 },
    { entries: 90, exits: 90 },
  ];
  expect(buildPeopleHistory([], null, { data, sampledThrough: utc('10:30') }, utc('07:30'), utc('10:45'))).toEqual([
    { ts: utc('08:30'), value: null, crossings: { start: utc('08:00'), end: utc('09:00'), entries: null, exits: 0 } },
    { ts: utc('10:15'), value: null, crossings: { start: utc('10:00'), end: utc('10:30'), entries: 5, exits: 2 } },
  ]);
  expect(buildPeopleHistory([], null, { data }, utc('07:30'), utc('11:30'))).toEqual([]);
});

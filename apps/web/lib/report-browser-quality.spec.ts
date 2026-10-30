import { isReportFactCatalogue, parseReportFactSelection } from './report-browser-quality';

const catalogue = { 'C-001': '3 cameras offline at capture time.', 'C-002': '12 detected incidents.',
  'C-003': 'Current occupancy unavailable.', 'C-004': 'Historical uptime unavailable.' };

it('accepts 1–16 distinct IDs from the authoritative catalogue', () => {
  expect(parseReportFactSelection('{"factIds":["C-001"]}', catalogue)).toEqual(['C-001']);
  expect(parseReportFactSelection('{"factIds":["C-002","C-001"]}', catalogue)).toEqual(['C-002', 'C-001']);
  expect(parseReportFactSelection(JSON.stringify({ factIds: Object.keys(catalogue) }), catalogue)).toEqual(Object.keys(catalogue));
});

it.each([
  '```json\n{\n  "factIds": ["C-001", "C-002"]\n}\n```',
  '```\n{"factIds":["C-001","C-002"]}\n```',
  '  ```json\r\n{"factIds":["C-001","C-002"]}\r\n```  ',
])('accepts a single complete JSON fence from the actual model: %s', text => {
  expect(parseReportFactSelection(text, catalogue)).toEqual(['C-001', 'C-002']);
});

it.each([
  '{"factIds":[]}', '{"factIds":["C-001","C-001"]}',
  '{"factIds":["C-001","C-999"]}', '{"factIds":["C-001",2]}',
  '{"factIds":["C-001","C-002"],"text":"900 people"}',
  '900 people',
  'Here is the report:\n```json\n{"factIds":["C-001","C-002"]}\n```',
  '```json\n{"factIds":["C-001","C-002"]}\n```\n900 people',
  '```javascript\n{"factIds":["C-001","C-002"]}\n```',
  '```json\n{"factIds":["C-001","C-999"]}\n```',
  '```json\n{"factIds":["C-001","C-001"]}\n```',
  '```json\n{"factIds":["C-001","C-002"],"text":"900 people"}\n```',
  '```json\n{"factIds":["C-001","C-002"]}\n```\n```json\n{}\n```',
  '{"factIds":["C-001","__proto__"]}', 'null', '[]',
])('rejects invalid or invented output: %s', text => {
  expect(parseReportFactSelection(text, catalogue)).toBeNull();
});

it('bounds facts and output instead of truncating a report', () => {
  expect(isReportFactCatalogue({})).toBe(false);
  expect(isReportFactCatalogue({ 'C-001': '', 'C-002': 'known' })).toBe(false);
  expect(isReportFactCatalogue({ ...catalogue, 'C-005': 'x'.repeat(8_001) })).toBe(false);
  expect(parseReportFactSelection(' '.repeat(1_025), catalogue)).toBeNull();
});

it('retains owner source facts alongside claim facts', () => {
  const facts = { ...catalogue, 'S-lprDecisions': '4 verified operator decisions.' };
  expect(parseReportFactSelection('{"factIds":["C-002","S-lprDecisions"]}', facts)).toEqual(['C-002', 'S-lprDecisions']);
});

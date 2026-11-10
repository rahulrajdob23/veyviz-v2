'use client';
import { useState } from 'react';
import type { ResponsePolicyV2 } from '@veyviz/contracts/dist/response-policy-v2';
import type { ResponsePolicySimulationV2 } from '@veyviz/contracts/dist/response-policy-simulation-v2';
import type { V2SourceChoice } from './response-policy-editor';

type Row = { selectorId: string; registryId: string; ageSeconds: string; kind: 'point' | 'state'; throughAgeSeconds: string };
type CoverageRow = { selectorId: string; registryId: string; fromAge: string; throughAge: string };
const blank = (): Row => ({ selectorId: '', registryId: '', ageSeconds: '', kind: 'point', throughAgeSeconds: '' });
const blankCoverage = (): CoverageRow => ({ selectorId: '', registryId: '', fromAge: '', throughAge: '' });

export function ResponsePolicyV2Simulation({ policy, sources, cameras, disabled, onChange, onRun }: { policy: ResponsePolicyV2; sources: readonly V2SourceChoice[]; cameras: readonly { id: string; label: string }[]; disabled: boolean; onChange: () => void; onRun: (sample: ResponsePolicySimulationV2, now: number) => void }) {
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [coverageRows, setCoverageRows] = useState<CoverageRow[]>([]);
  const [order, setOrder] = useState({ beforeId: '', afterId: '' });
  const [error, setError] = useState('');
  const choice = (selector: ResponsePolicyV2['selectors'][number]) => sources.filter(source => {
    const selectedIds = new Set(selector.registryIds), ownerIds = new Set(source.registryIds);
    return selector.kind === 'alert_type' && /^[a-f0-9]{64}$/.test(selector.sourceRevision ?? '') && source.id === selector.sourceId && source.kind === selector.kind && source.domainClass === selector.domainClass && source.available && source.sourceRevision === selector.sourceRevision &&
      selectedIds.size === selector.registryIds.length && ownerIds.size === source.registryIds.length && selectedIds.size === ownerIds.size && [...selectedIds].every(id => ownerIds.has(id));
  });
  const update = (index: number, value: Partial<Row>) => setRows(previous => previous.map((row, at) => at === index ? { ...row, ...value } : row));
  const updateCoverage = (index: number, value: Partial<CoverageRow>) => setCoverageRows(previous => previous.map((row, at) => at === index ? { ...row, ...value } : row));
  const run = () => {
    const now = Date.now(), samples: ResponsePolicySimulationV2['samples'] = [];
    for (const [index, row] of rows.entries()) {
      const selector = policy.selectors.find(item => item.id === row.selectorId);
      const age = Number(row.ageSeconds), through = Number(row.throughAgeSeconds);
      if (!selector || choice(selector).length !== 1 || !choice(selector)[0].registryIds.includes(row.registryId) || !selector.registryIds.includes(row.registryId) || !cameras.some(camera => camera.id === row.registryId) || row.ageSeconds.trim() === '' || !Number.isSafeInteger(age) || age < 0 || age * 1000 > now ||
        row.kind === 'state' && (row.throughAgeSeconds.trim() === '' || !Number.isSafeInteger(through) || through < 0 || through > age)) {
        setError('Choose an authorized source and camera and enter valid whole-second times.'); return;
      }
      samples.push({ id: `sample-${index + 1}`, selectorId: selector.id, registryId: row.registryId, onsetMs: now - age * 1000, kind: row.kind,
        ...(row.kind === 'state' ? { stateThroughMs: now - through * 1000 } : {}) });
    }
    const intervals: ResponsePolicySimulationV2['coverage'] = [];
    for (const coverage of coverageRows) {
      const selector = policy.selectors.find(item => item.id === coverage.selectorId), from = Number(coverage.fromAge), through = Number(coverage.throughAge);
      if (!selector || choice(selector).length !== 1 || !choice(selector)[0].registryIds.includes(coverage.registryId) || !selector.registryIds.includes(coverage.registryId) || !cameras.some(camera => camera.id === coverage.registryId) || !coverage.fromAge.trim() || !coverage.throughAge.trim() ||
        !Number.isSafeInteger(from) || !Number.isSafeInteger(through) || through < 0 || from < through || from * 1000 > now) {
        setError('Enter a valid hypothetical coverage interval and its source and camera.'); return;
      }
      intervals.push({ selectorId: selector.id, registryId: coverage.registryId, lowerMs: now - from * 1000, upperMs: now - through * 1000 });
    }
    const ordering: ResponsePolicySimulationV2['ordering'] = [];
    if (order.beforeId || order.afterId) {
      if (!samples.some(sample => sample.id === order.beforeId) || !samples.some(sample => sample.id === order.afterId) || order.beforeId === order.afterId) {
        setError('Choose two different samples for the hypothetical order.'); return;
      }
      ordering.push(order);
    }
    setError(''); onRun({ version: 'responsePolicySimulationV2', samples, coverage: intervals, ordering }, now);
  };
  return <fieldset disabled={disabled} onChange={onChange}><legend>Simulated occurrences</legend>
    <p>Samples are hypothetical. They create no events, cases, tasks or notifications; coverage and ordering are only simulated when specified below.</p>
    <p>Simulation is available only when every configured source is an alert type with a current catalog revision.</p>
    {rows.map((row, index) => <div key={index}>
      <label>Sample {index + 1} source <select value={row.selectorId} onChange={event => update(index, { selectorId: event.target.value, registryId: '' })}>
        <option value="">Choose a source</option>{policy.selectors.map(selector => <option key={selector.id} value={selector.id}>{choice(selector).length === 1 ? choice(selector)[0].label : 'Source unavailable'}</option>)}
      </select></label>
      <label>Sample {index + 1} camera <select value={row.registryId} onChange={event => update(index, { registryId: event.target.value })}>
        <option value="">Choose a camera</option>{policy.selectors.find(selector => selector.id === row.selectorId)?.registryIds.map(id => <option key={id} value={id}>{cameras.find(camera => camera.id === id)?.label ?? 'Camera unavailable'}</option>)}
      </select></label>
      <label>Seconds before preview <input type="number" min="0" step="1" value={row.ageSeconds} onChange={event => update(index, { ageSeconds: event.target.value })} /></label>
      <label>Sample type <select value={row.kind} onChange={event => update(index, { kind: event.target.value === 'state' ? 'state' : 'point' })}><option value="point">Occurrence</option><option value="state">State</option></select></label>
      {row.kind === 'state' && <label>State confirmed through, seconds before preview <input type="number" min="0" step="1" value={row.throughAgeSeconds} onChange={event => update(index, { throughAgeSeconds: event.target.value })} /></label>}
      {rows.length > 1 && <button type="button" onClick={() => { onChange(); setOrder({ beforeId: '', afterId: '' }); setRows(previous => previous.filter((_, at) => at !== index)); }}>Remove sample</button>}
    </div>)}
    <button type="button" disabled={rows.length >= 64} onClick={() => { onChange(); setRows(previous => [...previous, blank()]); }}>Add sample</button>
    <fieldset><legend>Optional simulated coverage</legend><p>This is a test assumption, not proof of real coverage.</p>
      {coverageRows.map((coverage, index) => <div key={index}>
      <label>Coverage {index + 1} source <select value={coverage.selectorId} onChange={event => updateCoverage(index, { selectorId: event.target.value, registryId: '' })}>
        <option value="">No coverage assumption</option>{policy.selectors.map(selector => <option key={selector.id} value={selector.id}>{choice(selector).length === 1 ? choice(selector)[0].label : 'Source unavailable'}</option>)}
      </select></label>
      <label>Coverage {index + 1} camera <select value={coverage.registryId} onChange={event => updateCoverage(index, { registryId: event.target.value })}>
        <option value="">Choose a camera</option>{policy.selectors.find(selector => selector.id === coverage.selectorId)?.registryIds.map(id => <option key={id} value={id}>{cameras.find(camera => camera.id === id)?.label ?? 'Camera unavailable'}</option>)}
      </select></label>
      <label>Coverage starts, seconds before preview <input type="number" min="0" step="1" value={coverage.fromAge} onChange={event => updateCoverage(index, { fromAge: event.target.value })} /></label>
      <label>Coverage ends, seconds before preview <input type="number" min="0" step="1" value={coverage.throughAge} onChange={event => updateCoverage(index, { throughAge: event.target.value })} /></label>
      <button type="button" onClick={() => { onChange(); setCoverageRows(previous => previous.filter((_, at) => at !== index)); }}>Remove coverage {index + 1}</button>
      </div>)}
      <button type="button" disabled={coverageRows.length >= 64} onClick={() => { onChange(); setCoverageRows(previous => [...previous, blankCoverage()]); }}>Add simulated coverage</button>
    </fieldset>
    <fieldset><legend>Optional simulated ordering</legend><p>This is a test assumption, not proof of real event order.</p>
      <label>Earlier sample <select value={order.beforeId} onChange={event => setOrder({ ...order, beforeId: event.target.value })}>
        <option value="">No ordering assumption</option>{rows.map((_, index) => <option key={index} value={`sample-${index + 1}`}>Sample {index + 1}</option>)}
      </select></label>
      <label>Later sample <select value={order.afterId} onChange={event => setOrder({ ...order, afterId: event.target.value })}>
        <option value="">Choose a sample</option>{rows.map((_, index) => <option key={index} value={`sample-${index + 1}`}>Sample {index + 1}</option>)}
      </select></label>
    </fieldset>
    <button type="button" onClick={run}>Run simulation</button>{error && <p role="alert">{error}</p>}
  </fieldset>;
}

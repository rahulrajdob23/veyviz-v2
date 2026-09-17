import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('operator-fact runtime wiring', () => {
  const source = (file: string) => readFileSync(join(__dirname, file), 'utf8');

  it('registers the owner-backed reader and exposes its controller', () => {
    const runtime = source('analytics-runtime.module.ts');
    const core = source('analytics-core.module.ts');
    expect(runtime).toContain('TopologyOperatorFactConfigurationOwner');
    expect(runtime).toContain('buildTopologyBackedOperatorFactReader');
    expect(runtime).toContain('OPERATOR_FACT_SITE_READER');
    expect(core).toContain('OperatorFactController');
  });
});

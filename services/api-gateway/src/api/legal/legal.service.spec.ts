import { readFileSync } from 'node:fs';

describe('LegalService target ownership', () => {
  const source = readFileSync(__filename.replace(/\.spec\.ts$/, '.ts'), 'utf8');

  it('routes legal commands to legal-service rather than topology-service', () => {
    expect(source).toContain(
      "hostEnvKeys: ['LEGAL_SERVICE_HOST', 'LEGAL_HOST']",
    );
    expect(source).toContain(
      "portEnvKeys: ['LEGAL_SERVICE_PORT', 'LEGAL_PORT']",
    );
    expect(source).toContain("defaultHost: 'legal-service'");
    expect(source).not.toContain(
      "hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST']",
    );
  });

  it('preserves canonical legal command names', () => {
    expect(source).toContain("'legal.documents.current'");
    expect(source).toContain("'legal.acceptance.status'");
    expect(source).toContain("'legal.acceptance.accept'");
    expect(source).toContain("'legal.acceptance.audit.list'");
  });
});

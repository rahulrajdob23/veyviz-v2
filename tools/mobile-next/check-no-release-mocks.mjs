import { execFileSync } from 'node:child_process';

const runtimePaths = [
  'apps/mobile-next/app',
  'apps/mobile-next/src',
  'apps/mobile-next/*.ts',
  'apps/mobile-next/*.tsx',
];

const forbidden = [
  'mock-token',
  'device-123',
  'ABC-1234',
  'Front Door Cam',
  'activeCameras: 5',
  'alerts: 12',
  "tenantId = 'default'",
  "tenantId: 'default'",
  "platform: 'ios' as const",
  'Simulating the dashboard fetch',
  'We would use the real session in production',
  'setData({ metrics',
  'setRecordings([{',
  'setVisits([{',
];

function trackedMatches(pattern) {
  try {
    return execFileSync(
      'git',
      ['grep', '-n', '-I', '-F', pattern, '--', ...runtimePaths],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  } catch (error) {
    if (error.status === 1) return '';
    throw error;
  }
}

const failures = forbidden.flatMap((pattern) => {
  const matches = trackedMatches(pattern);
  return matches ? [`Forbidden release fixture '${pattern}':\n${matches}`] : [];
});

if (failures.length > 0) {
  console.error(failures.join('\n\n'));
  process.exitCode = 1;
} else {
  console.log('No prohibited mobile-next runtime mocks or fabricated fallbacks found.');
}

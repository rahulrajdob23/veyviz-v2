import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { TicketingActionGroupCheck } from './ticketing-claim-release-issuer';

const command = 'iam.staff-groups.ticket-action-eligibility.v3';
const purpose = 'api-gateway-core-to-iam:ticket-action-eligibility:v3';

export async function readTicketingActionGroupEligibility(request: TicketingActionGroupCheck) {
  const env = process.env;
  if (env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED !== 'true' ||
      request.scope.tenantId !== env.TICKETING_STAFF_GROUPS_TENANT_ID) return null;

  let client: ReturnType<typeof createInternalTcpClient> | undefined;
  try {
    const file = env.GATEWAY_IAM_TICKET_ACTION_TOKEN_FILE?.trim();
    if (file !== '/run/ticketing-iam-auth/token') return null;
    const key = readFileSync(file, 'utf8').trim();
    if (Buffer.byteLength(key) < 32 || key === env.INTERNAL_SERVICE_TOKEN?.trim() || key === env.IAM_INTERNAL_SERVICE_TOKEN?.trim()) return null;
    const issuedAt = Date.now();
    const expiresAt = issuedAt + 15_000;
    const mac = createHmac('sha256', key).update(JSON.stringify([
      purpose, command, issuedAt, expiresAt, ruleEpisodeHash(request),
    ])).digest('hex');
    client = createInternalTcpClient({
      hostEnvKeys: [], portEnvKeys: [], defaultHost: 'iam-service', defaultPort: 7013,
      tlsServername: 'iam-service', tlsEnabledEnvKeys: ['IAM_SERVICE_TLS_ENABLED'], tlsRequired: true,
    });
    return await firstValueFrom(client.send<unknown>({ cmd: 'iam.staff-groups.ticket-action-eligibility.v3' },
      { request, proof: { purpose, issuedAt, expiresAt, mac } }).pipe(timeout({ first: 5000 })));
  } catch {
    return null;
  } finally {
    client?.close();
  }
}

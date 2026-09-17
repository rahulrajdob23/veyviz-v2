import { HttpException, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import type { EntitlementResolution } from '@veyviz/contracts';

import { requireSharedInternalToken } from './internal-token';
import { resolvePolicyAuditTlsOptions } from './policy-audit.client';
import type {
  EntitlementSnapshotPointer,
  EntitlementSnapshotReader,
} from '../domain/tenant-role-bootstrap.service';

/**
 * THE INNER CALL MUST GIVE UP BEFORE THE OUTER ONE DOES, and this number is chosen against the
 * outer one rather than picked.
 *
 * The chain is `tenancy saga -> iam.tenant.bootstrap-roles -> tenancy.entitlements.resolve`, and the
 * OUTER hop already gives up at 30 s (`services/tenancy/src/iam-identity-provisioner.ts`,
 * `TENANCY_IAM_RPC_TIMEOUT_MS`). With no timeout here this call had no upper bound at all: the saga
 * abandoned its half at 30 s and re-drove, while the IAM-side call it abandoned stayed live on a
 * socket nobody was reading. Across a tenancy outage those accumulate — one per attempt, per
 * operation, held until the transport itself notices — which is a slow leak on the service that
 * every other one authenticates against.
 *
 * 10 s, so the whole read (including one hop and a Mongo lookup) still fits inside the outer budget
 * with room for IAM's own work either side of it. Deliberately NOT an env knob: a value nobody sets
 * is a knob that only ever gets set wrong, and its correctness is a RELATIONSHIP to the outer
 * timeout rather than a per-cell preference.
 */
const READ_TIMEOUT_MS = 10_000;

/**
 * The `ENTITLEMENT_SNAPSHOT_READER` that has been missing since `iam.tenant.bootstrap-roles` was
 * built. It asks `services/tenancy` — which owns the plan catalogue, the entitlement resolver and
 * the tenant aggregate (`delivery/README.md` ownership matrix, L1 row) — and returns its answer
 * unchanged. It parses nothing, judges nothing and holds no plan data: `TenantRoleBootstrapService`
 * validates the reply with the contract's own schema, and putting a second opinion here would put
 * the entitlement decision in two systems, which is what `l1-2.md` semantics #1 forbids.
 */
@Injectable()
export class TenancyEntitlementSnapshotClient
  implements EntitlementSnapshotReader, OnModuleDestroy
{
  private client?: ClientProxy;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  async read(pointer: EntitlementSnapshotPointer): Promise<EntitlementResolution> {
    try {
      return (await firstValueFrom(
        this.getClient()
          .send(
            { cmd: 'tenancy.entitlements.resolve' },
            {
              tenantId: pointer.tenantId,
              planId: pointer.planId,
              entitlementRevision: pointer.entitlementRevision,
              // The saga's own proof that it caused this read. The shared internal token below
              // proves only that a pod in this cell is calling — which is what the round-2 review
              // found is true of EVERY pod — so the capability is the part that actually authorizes
              // anything. Relayed verbatim and never inspected here.
              entitlementReadCapability: pointer.entitlementReadCapability,
              internalToken: requireSharedInternalToken('entitlement snapshot reads'),
            },
          )
          // `rxjs`'s `TimeoutError` carries no status, so `asRefusalOrOutage` passes it through
          // untouched and `readSnapshot` classifies it as `readerUnreachable` — retryable, which is
          // what a timed-out read is. A timeout must never be mistaken for a refusal.
          .pipe(timeout(READ_TIMEOUT_MS)),
      )) as EntitlementResolution;
    } catch (error) {
      throw asRefusalOrOutage(error);
    }
  }

  async onModuleDestroy() {
    await this.client?.close();
  }

  private getClient() {
    const host = requireTenancyHost(this.env);
    this.client ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: Number(this.env.TENANCY_SERVICE_PORT?.trim() || 7015),
        // Same CA and the same switch as every other internal call this service makes; only the
        // `servername` differs, because that is what the peer certificate is checked against.
        tlsOptions: resolvePolicyAuditTlsOptions(this.env, host),
      },
    });
    return this.client;
  }
}

function requireTenancyHost(env: NodeJS.ProcessEnv): string {
  const host = env.TENANCY_SERVICE_HOST?.trim();
  if (!host) throw new Error('TENANCY_SERVICE_HOST is required for entitlement snapshot reads.');
  return host;
}

/**
 * TURN A NEST TCP REJECTION BACK INTO SOMETHING `readSnapshot` CAN CLASSIFY, AND THIS IS THE WHOLE
 * REASON THIS FILE IS NOT THREE LINES.
 *
 * `TenantRoleBootstrapService.readSnapshot` branches on `error instanceof HttpException &&
 * error.getStatus() < 500`: a REFUSAL is rethrown so the saga stops, anything else becomes
 * `entitlement_snapshot_reader_unreachable` and is re-driven. Over Nest TCP that test is always
 * false. `services/tenancy/src/http-rpc-exception.filter.ts` serialises its `BadRequestException`
 * to a PLAIN OBJECT `{status, statusCode, message, ...}` and the client rejects with exactly that —
 * no class, no prototype, no `getStatus`. So without this translation every refusal tenancy states
 * is misread as an outage, and a permanently malformed request is retried until
 * `tenancy_attempts_exhausted` instead of failing once and loudly. Reconstructing the
 * `HttpException` here is the narrowest place to fix it: the seam that flattened the status is the
 * seam that restores it, and `readSnapshot` keeps a single rule for local and remote refusals.
 *
 * 5xx and anything unrecognised are passed through untouched, so a genuine outage still classifies
 * as one.
 */
export function asRefusalOrOutage(error: unknown): unknown {
  if (error instanceof HttpException) return error;
  if (!error || typeof error !== 'object') return error;

  const raw = error as { status?: unknown; statusCode?: unknown; message?: unknown };
  const status = numericStatus(raw.status) ?? numericStatus(raw.statusCode);
  if (status === null || status < 400 || status >= 500) return error;

  return new HttpException(
    typeof raw.message === 'string' && raw.message.trim()
      ? raw.message
      : 'entitlement snapshot read refused',
    status,
  );
}

function numericStatus(value: unknown): number | null {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(parsed) && parsed >= 100 && parsed <= 599 ? parsed : null;
}

/**
 * The reader, or NOTHING when this deployment has not been told where the entitlement authority is.
 *
 * NOT a defaulted host, and that is a deliberate break from `PolicyAuditClient`, which falls back to
 * `'policy-audit-service'`. `TENANT_ROLE_BOOTSTRAP_REASONS` splits `readerUnconfigured` from
 * `readerUnreachable` precisely so "nobody wired this in" and "the reader is down" send an operator
 * to different places — one clears with a deploy, the other with a retry. A default host would
 * delete that distinction at the only point where it is observable: an unwired cell would dial a
 * service name that resolves to nothing and report an outage that is really a missing ConfigMap
 * key. Returning `undefined` keeps `readerUnconfigured` reachable AND true.
 *
 * `IamModule` has no `TENANCY_SERVICE_HOST` today and `deploy/k8s/base/platform-core/tenancy/
 * network-policy.yaml` admits only `api-gateway-core` on port 7015, so every cell answers
 * `entitlement_snapshot_reader_unconfigured` until the deploy lane lands both. Contract request
 * `l1-16.md`.
 */
export function createEntitlementSnapshotReader(
  env: NodeJS.ProcessEnv = process.env,
): EntitlementSnapshotReader | undefined {
  return env.TENANCY_SERVICE_HOST?.trim() ? new TenancyEntitlementSnapshotClient(env) : undefined;
}

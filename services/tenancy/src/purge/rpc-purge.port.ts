import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom, timeout } from 'rxjs';
import { tenantPurgeCommandOwner, type TenantPurgeResult } from '@veyviz/contracts';
import {
  NO_MESSAGE_HANDLER,
  TenantPurgeSendError,
  TenantPurgeTargetUnconfiguredError,
  readPurgeResult,
  type TenantPurgePort,
} from './tenant-purge';

/**
 * The purge fan-out's transport, over the same Nest TCP seam every other internal call uses.
 *
 * SHAPE COPIED FROM `iam-identity-provisioner.ts`, deliberately and almost line for line: the same
 * `ClientProxyFactory` TCP client, the same outbound TLS with the same fail-closed CA rule, the same
 * one-reconnect-not-a-retry-budget, the same per-call token read so a CSI rotation lands without a
 * restart. Two different answers in this repo to "how does tenancy call another service" is one
 * answer too many.
 *
 * WHAT IS DIFFERENT, AND IT IS THE ONLY THING: that adapter talks to ONE service, so it holds one
 * client and reads two environment keys. This one talks to as many owner services as
 * `TENANT_PURGE_COMMANDS` names, so the host, the port and the client are all derived from the
 * command. A fourteen-entry table mapping command to host is the thing that goes stale, and the
 * failure it produces is the worst available — a purge command sent to the wrong service, which
 * either answers nothing or, if that service happens to serve the name, deletes against a tenant id
 * in somebody else's database.
 *
 * IT INTERPRETS NOTHING. A refusal comes back as `{ok: false}` and a transport fault throws; the
 * step decides what either means. See `TenantPurgePort`.
 */

/** Outbound TLS default, matching `iam-identity-provisioner.ts`. */
const DEFAULT_CA_PATH = '/run/internal-http-pki/internal-http-ca.crt';

/**
 * The environment keys that say where an owner service lives, derived from the command rather than
 * tabulated against it.
 *
 * `alerts.tenant.purge` -> `ALERTS_SERVICE_HOST` / `ALERTS_SERVICE_PORT`;
 * `device-identity.tenant.purge` -> `DEVICE_IDENTITY_SERVICE_HOST` / `_PORT`. That is the convention
 * every consumer in `services/api-gateway` already follows, so this rule is a reading of the existing
 * wiring rather than a new one.
 *
 * NO DEFAULT HOST AND NO DEFAULT PORT. A guessed host is a purge command sent somewhere nobody
 * chose, and a guessed port is a connection refused that reads as an outage. Unset means this cell
 * has not been told where that owner is, which is a DEPLOY-shaped problem — so the step parks rather
 * than spending the operation's attempt budget on it.
 *
 * THIS DERIVATION IS ALSO WHY `runtime-config` IS NO LONGER A PURGE COMMAND AT ALL. It used to be one
 * and this comment used to name it here as the third example. `services/runtime-config-controller` is
 * a plain Kubernetes controller with no internal-RPC listener, so there was no address to derive and
 * the walk parked at that owner permanently — a tenant deletion could not reach `DELETED`. It now
 * declares `tenantPurgeDelegatedTo: 'topology'` in the data-authority catalog and its collections are
 * carried by `topology.tenant.purge`. Nothing here needed a second transport; the owner list stopped
 * naming a service this one cannot address.
 */
export function purgeTargetEnvKeys(command: string): { host: string; port: string } {
  const owner = tenantPurgeCommandOwner(command).toUpperCase().replace(/-/g, '_');
  return { host: `${owner}_SERVICE_HOST`, port: `${owner}_SERVICE_PORT` };
}

/**
 * The internal token this owner accepts, and there are exactly two answers in this platform.
 *
 * IAM guards its commands with `IAM_INTERNAL_SERVICE_TOKEN`; every other service guards its own with
 * the shared `INTERNAL_SERVICE_TOKEN`, which this pod already reads for its OWN inbound guard
 * (`internal-auth.ts`). Both accept a `_FILE` form and the file wins outright when it is configured —
 * see `readToken` for why a configured source that fails is an error rather than a cue to try the
 * other one.
 */
function tokenEnvKeys(command: string): { file: string; value: string } {
  return tenantPurgeCommandOwner(command) === 'iam'
    ? { file: 'IAM_INTERNAL_SERVICE_TOKEN_FILE', value: 'IAM_INTERNAL_SERVICE_TOKEN' }
    : { file: 'INTERNAL_SERVICE_TOKEN_FILE', value: 'INTERNAL_SERVICE_TOKEN' };
}

/**
 * File first — and if a file is configured, the file is the ONLY answer.
 *
 * Verbatim reasoning from `iam-identity-provisioner.ts`'s `readIamToken`: silent fallback to an
 * environment value when a configured mount is missing or empty is precisely the state a CSI mount
 * is in DURING A ROTATION, and it leaves the pod authenticating with a credential nobody chose.
 */
function readToken(command: string): string {
  const keys = tokenEnvKeys(command);
  const path = process.env[keys.file]?.trim();
  if (path) {
    if (!existsSync(path))
      throw new Error(`${keys.file} is configured but the file is not present`);
    const fileToken = readFileSync(path, 'utf8').trim();
    if (!fileToken) throw new Error(`${keys.file} is configured but the file is empty`);
    return fileToken;
  }
  const token = process.env[keys.value]?.trim();
  if (!token) throw new Error(`${keys.value} is required to send ${command}`);
  return token;
}

/** Outbound client TLS, on by default, failing closed when the CA is missing. */
function internalClientTlsOptions(servername: string): ConnectionOptions | undefined {
  const enabled = (process.env.INTERNAL_SERVICE_TLS_ENABLED ?? 'true').trim().toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;
  const caPath = process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || DEFAULT_CA_PATH;
  if (!existsSync(caPath)) {
    if (process.env.NODE_ENV === 'test') return undefined;
    throw new Error(`INTERNAL_SERVICE_CA_CERT_FILE is missing: ${caPath}`);
  }
  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}

function positiveInt(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : '';
}

function isTransientTransportError(error: unknown): boolean {
  const text = errorText(error);
  const code =
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';
  return (
    /ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|TimeoutError/i.test(code) ||
    /socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout has occurred/i.test(
      text,
    )
  );
}

@Injectable()
export class RpcTenantPurgePort implements TenantPurgePort, OnModuleDestroy {
  private readonly logger = new Logger(RpcTenantPurgePort.name);
  private readonly clients = new Map<string, ClientProxy>();
  /**
   * Matches `TENANCY_IAM_RPC_TIMEOUT_MS`'s 30 s, which sits well inside the engine's 60 s lease —
   * renewed at a third of its length while a step runs, so a slow owner cannot cost this worker its
   * claim. A purge is a bounded set of `deleteMany` calls, not a scan, so 30 s is generous.
   */
  private readonly rpcTimeoutMs = positiveInt(process.env.TENANCY_PURGE_RPC_TIMEOUT_MS) ?? 30_000;

  async onModuleDestroy() {
    for (const client of this.clients.values()) await client.close().catch(() => undefined);
    this.clients.clear();
  }

  async purge(
    command: string,
    request: { tenantId: string; purgeId: string },
  ): Promise<TenantPurgeResult> {
    const target = this.resolveTarget(command);
    const message = {
      internalToken: readToken(command),
      tenantId: request.tenantId,
      purgeId: request.purgeId,
    };

    let reply: unknown;
    try {
      reply = await this.sendOnce(target, command, message);
    } catch (error) {
      if (!isTransientTransportError(error)) throw this.toSendError(command, error);
      // One reconnect, not a retry budget — see `iam-identity-provisioner.ts`. A Nest TCP client
      // whose socket died stays dead for every subsequent send, so without this the engine's own
      // retries would each fail instantly against the same broken socket and exhaust the attempt
      // budget without the owner service ever being reached.
      await this.clients
        .get(target.key)
        ?.close()
        .catch(() => undefined);
      this.clients.delete(target.key);
      try {
        reply = await this.sendOnce(target, command, message);
      } catch (retried) {
        throw this.toSendError(command, retried);
      }
    }

    const result = readPurgeResult(reply, command);
    if (result) return result;
    // AN UNREADABLE ANSWER IS A REFUSAL, NEVER A PASS. The owner replied with something that is not
    // a `TenantPurgeResult` — most likely `{ok: true}` with no `deleted` map, or one that does not
    // name every collection this owner is declared to own. Those are the two shapes of a handler
    // reporting success without having enumerated anything, and the command is passed so the second
    // can be checked at all. Non-retryable: the same handler answers the same shape every attempt.
    this.logger.warn(`${command} answered a reply this driver cannot read as a purge result`);
    return { ok: false, reason: 'purge_reply_unreadable' };
  }

  private resolveTarget(command: string): { key: string; host: string; port: number } {
    const keys = purgeTargetEnvKeys(command);
    const host = process.env[keys.host]?.trim();
    if (!host) throw new TenantPurgeTargetUnconfiguredError(command, keys.host);
    const port = positiveInt(process.env[keys.port]);
    if (!port) throw new TenantPurgeTargetUnconfiguredError(command, keys.port);
    return { key: `${host}:${port}`, host, port };
  }

  private sendOnce(
    target: { key: string; host: string; port: number },
    command: string,
    message: Record<string, unknown>,
  ) {
    return firstValueFrom(
      this.client(target).send({ cmd: command }, message).pipe(timeout(this.rpcTimeoutMs)),
    );
  }

  /**
   * `protected` and short so a spec can drive this adapter over a fake socket without the production
   * path gaining a constructor parameter. Same reason and same shape as
   * `IamIdentityProvisioner.createClient` and `TenantOperationEngine.stepsFor`.
   *
   * KEYED ON host:port RATHER THAN ON THE COMMAND, because several owner services can and do share a
   * pod in a cost cell. Keying on the command would open one socket per command to the same address.
   */
  protected client(target: { key: string; host: string; port: number }): ClientProxy {
    const existing = this.clients.get(target.key);
    if (existing) return existing;
    const created = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host: target.host,
        port: target.port,
        tlsOptions: internalClientTlsOptions(target.host),
      },
    });
    this.clients.set(target.key, created);
    return created;
  }

  /**
   * Two dispositions, and the split is the point of this method.
   *
   * NO HANDLER — the owner answered that it does not serve this command. That is thirteen of the
   * fourteen purge commands today, and it must never read as either of the other two things it
   * resembles: as an outage it would be retried eight times and recorded as an exhausted attempt
   * budget, sending an operator to inspect a service that is perfectly healthy; as a success it would
   * let a purge march to `DELETED` over a service that deleted nothing.
   *
   * Everything else is UNREACHABLE, which is retryable — an owner that is restarting during a rollout
   * is the ordinary case and the engine's backoff is what waits for it.
   */
  private toSendError(command: string, error: unknown): TenantPurgeSendError {
    if (NO_MESSAGE_HANDLER.test(errorText(error))) {
      return new TenantPurgeSendError('unserved', command);
    }
    return new TenantPurgeSendError('unreachable', command);
  }
}

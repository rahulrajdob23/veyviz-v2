import { NestFactory } from '@nestjs/core';
import { readKeycloakSecret } from './clients/keycloak-admin.service';
import {
  IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND,
  OPERATOR_BOOTSTRAP_SECRET_ENV,
  OPERATOR_BOOTSTRAP_SECRET_FILE_ENV,
  OperatorRealmBootstrapService,
  computeBootstrapAuthorization,
  type OperatorRealmBootstrapResult,
} from './domain/operator-realm-bootstrap.service';
import { OperatorRealmBootstrapModule } from './operator-realm-bootstrap.module';

/**
 * Stands the Veyviz operator realm up, from inside the cell, as ONE authorised act.
 *
 * WHY THIS EXISTS. `iam.operator-realm.bootstrap` is a `@MessagePattern` and had no sender
 * anywhere in the repository, so the documented procedure was for an operator to invent a Nest TCP
 * client, its TLS setup, its pod placement and its secret handling. That is a manual procedure our
 * own code can perform, which this project does not ask of an operator.
 *
 * WHY IT IS NOT AN RPC CLIENT. It runs INSIDE the iam image, so it resolves the provisioner out of
 * `IamModule` directly. That removes the transport entirely rather than reimplementing it: no TCP,
 * no TLS handshake, no client-certificate question (IAM sets `requestCert: false` and never asks
 * for one — an earlier revision of the runbook claimed otherwise), and nothing to admit through
 * `iam-service-boundary`, which only accepts named workloads. The Job runs as `iam-service` with
 * `iam-service`'s own mounts, so it IS the principal the secret is bound to, rather than a second
 * principal that has to be let in.
 *
 * EVERY REFUSAL BELONGS TO THE SERVICE, NOT TO THIS FILE. It computes no policy: the realm must be
 * configured, the assertion must verify, the envelope realm must match. This entrypoint's only job
 * is to gather inputs the way a deployment supplies them, relay the reason code, and set an exit
 * code. A second copy of any of those rules here is how the pod and the RPC path start
 * disagreeing about who may create an operator.
 */

/** The administrator who receives the one-time invitation link. Not a credential. */
export const OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV = 'IAM_OPERATOR_BOOTSTRAP_ADMIN_EMAIL';

/** Recorded on the audit row, so a realm created here names a human rather than a hostname. */
export const OPERATOR_BOOTSTRAP_ACTOR_ENV = 'IAM_OPERATOR_BOOTSTRAP_ACTOR_ID';

/** Emitted when the entrypoint cannot even reach the service. Distinct from every service reason. */
export const OPERATOR_BOOTSTRAP_MAIN_REASONS = {
  /** No administrator address was supplied by the Job. Clears with a values change, not a retry. */
  adminEmailUnconfigured: 'operator_bootstrap_admin_email_unconfigured',
} as const;

export type OperatorRealmBootstrapRun = {
  exitCode: 0 | 1;
  /** One machine-readable line, written to stdout so `kubectl logs` shows it without a filter. */
  line: string;
};

type BootstrapLike = {
  bootstrap(input: {
    tenantId: string;
    adminEmail: string;
    actorId: string;
    bootstrapAuthorization?: string;
  }): Promise<OperatorRealmBootstrapResult>;
};

/**
 * Everything except the Nest wiring, so it is testable without a Mongo connection.
 *
 * `env` is the ONLY input. There is deliberately no argv parsing anywhere in this module: an
 * argument lands in the pod spec, in `ps`, in shell history and in any log that echoes a command
 * line, and the bootstrap secret is exactly the credential that must not. The secret is read
 * through `readKeycloakSecret`, which resolves the CSI file mount the chart already projects at
 * `IAM_OPERATOR_BOOTSTRAP_SECRET_FILE` — the same resolver `SMTP_PASS` and the Keycloak client
 * secrets use, rather than a second subtly different one.
 */
export async function runOperatorRealmBootstrap(
  bootstrap: BootstrapLike,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OperatorRealmBootstrapRun> {
  const emit = (fields: Record<string, unknown>) =>
    JSON.stringify({ event: 'operator_realm_bootstrap', ...fields });

  // Read but NOT judged here. An unset realm is refused by the service with `realmUnconfigured`,
  // and it must stay refused there: this path and the RPC path have to fail closed on the same
  // rule, and a check here would be a second copy that can rot. Passing '' reaches that refusal.
  const realm = env.PLATFORM_OPERATOR_REALM?.trim() ?? '';

  const adminEmail = env[OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV]?.trim() ?? '';
  if (!adminEmail) {
    // The one refusal this file owns, because the service raises a 400 for a missing address and a
    // stack trace is a poor thing to hand an operator reading Job logs. Named separately from
    // every service reason so it cannot be mistaken for one.
    return {
      exitCode: 1,
      line: emit({
        ok: false,
        reason: OPERATOR_BOOTSTRAP_MAIN_REASONS.adminEmailUnconfigured,
        detail: `set ${OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV} on the Job`,
      }),
    };
  }

  // Absent secret -> undefined assertion -> the service answers
  // `operator_bootstrap_authorization_unconfigured`. Deliberately NOT short-circuited here: that
  // reason tells an operator the Terraform apply has not landed, and it must arrive whether the
  // command was driven from this Job or over RPC.
  const secret = readKeycloakSecret(
    OPERATOR_BOOTSTRAP_SECRET_ENV,
    OPERATOR_BOOTSTRAP_SECRET_FILE_ENV,
  );
  const bootstrapAuthorization = secret
    ? computeBootstrapAuthorization(realm, adminEmail, secret)
    : undefined;

  const result = await bootstrap.bootstrap({
    tenantId: realm,
    adminEmail,
    actorId: env[OPERATOR_BOOTSTRAP_ACTOR_ENV]?.trim() || 'operator-realm-bootstrap-job',
    bootstrapAuthorization,
  });

  // The outcomes are what makes a re-run legible: a settled realm reports every resource
  // `unchanged` and writes nothing. Relayed verbatim rather than summarised, because "converged"
  // on a run that wrote nothing is precisely the report that hides a real repair.
  const outcomes = result.results.map((entry) => `${entry.resource}=${entry.outcome}`);

  if (!result.success) {
    return {
      exitCode: 1,
      line: emit({
        ok: false,
        // The closed-vocabulary code, surfaced. `realmUnconfigured` and
        // `authorizationUnconfigured` both mean "a deploy has not landed" but point at different
        // deploys, and an operator must be able to tell them apart from the log alone.
        reason: result.reason,
        failedResource: result.failedResource,
        invitationStatus: result.invitationStatus,
        outcomes,
      }),
    };
  }

  return {
    exitCode: 0,
    line: emit({
      ok: true,
      realm: result.realm,
      // `pending` means the link is out and nobody has redeemed it; the operator's permissions are
      // bound on the FIRST RE-RUN AFTER they set their password, which is why this is reported
      // rather than treated as finished.
      invitationStatus: result.invitationStatus,
      smtpConfigured: result.smtpConfigured,
      outcomes,
    }),
  };
}

/** Exported so the spec can drive `main()` itself rather than only the function under it. */
export const OPERATOR_BOOTSTRAP_MODULE = OperatorRealmBootstrapModule;

export async function main(): Promise<void> {
  // The MINIMAL module, never IamModule. IamModule boots a 250 ms security-outbox dispatcher that
  // claims real security events, a Redis connection and the invitation reconciler — continuous
  // work a one-shot bootstrap has no business starting, and which this Job carries neither the
  // signing secret nor the signaling token to complete.
  const app = await NestFactory.createApplicationContext(OPERATOR_BOOTSTRAP_MODULE, {
    logger: ['log', 'warn', 'error'],
  });
  try {
    const run = await runOperatorRealmBootstrap(app.get(OperatorRealmBootstrapService));
    console.log(run.line);
    if (run.exitCode !== 0) process.exitCode = run.exitCode;
  } finally {
    // In `finally` so a throw from the command still closes the Mongo connection and lets the pod
    // exit instead of hanging until the Job's deadline.
    await app.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(
      `[${IAM_OPERATOR_REALM_BOOTSTRAP_COMMAND}] failed`,
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}

/**
 * Guard 1 of the three pack 13 § 10 requires around the sandbox payment adapter: fail closed at
 * BOOT.
 *
 * "The answer is an adapter, never a branch. A `if (env === 'staging')` in the activation path is
 * precisely the RCA class-3/class-4 shape that eventually ships." So there is no environment test
 * anywhere in the activation path — the adapter is SELECTED here, once, at startup, and if the
 * selection is not allowed for this environment the process throws and crash-loops.
 *
 * A service that will not start is a visible failure. A service that quietly accepts free payments
 * is not.
 */
import {
  BILLING_PAYMENT_PROVIDER_MODES,
  type BillingPaymentProviderMode,
} from '@veyviz/contracts/dist/billing-commands';

/**
 * The environments in which an INR 0 payment may qualify as paid.
 *
 * This is `global.environment` from the Helm values, which reads `staging` in
 * `veyviz-staging-premium-shared-cost.yaml` and `prod` in every other profile. It is a LIST of
 * one rather than a boolean because the thing being named is "which environments may mint money
 * out of nothing", and that question has an answer per environment, not a yes/no.
 *
 * Pinned by `payment-mode.spec.ts` to be exactly `['staging']`: widening it is the one edit that
 * turns this guard off, so it has to fail a test rather than pass review.
 */
export const SANDBOX_ENVIRONMENTS = ['staging'] as const;

/** Env var carrying `global.environment`. Wired by the deploy — see `l7-2.md` part 3. */
export const BILLING_ENVIRONMENT_ENV_KEY = 'BILLING_ENVIRONMENT';

/** Env var carrying the adapter selection: `razorpay | phonepe | sandbox`. */
export const PAYMENT_PROVIDER_MODE_ENV_KEY = 'PAYMENT_PROVIDER_MODE';

/**
 * NO DEFAULT, DELIBERATELY. An unset environment name under sandbox mode has to be a refusal: the
 * one situation this guard exists for is a chart that forgot to set it, and defaulting to
 * anything — `prod` included — answers the question the operator failed to answer. The literal
 * `unset` below can never appear in `SANDBOX_ENVIRONMENTS`, so an unset value fails closed.
 */
export function resolveBillingEnvironment(
  env: Record<string, string | undefined> = process.env,
): string {
  return env[BILLING_ENVIRONMENT_ENV_KEY]?.trim() || 'unset';
}

/**
 * Resolves the adapter for this process, or throws.
 *
 * Throws on: an unknown mode, and sandbox mode outside a sandbox environment. Does NOT throw on a
 * missing mode — an unset `PAYMENT_PROVIDER_MODE` resolves to `razorpay`, the live default, so
 * the failure mode of a forgotten setting is "no free payments" rather than "free payments".
 */
export function resolvePaymentProviderMode(
  env: Record<string, string | undefined> = process.env,
): BillingPaymentProviderMode {
  const raw = env[PAYMENT_PROVIDER_MODE_ENV_KEY]?.trim();
  const mode = (raw || 'razorpay') as BillingPaymentProviderMode;

  if (!(BILLING_PAYMENT_PROVIDER_MODES as readonly string[]).includes(mode)) {
    throw new Error(
      `${PAYMENT_PROVIDER_MODE_ENV_KEY}='${raw}' is not a known payment provider mode ` +
        `(${BILLING_PAYMENT_PROVIDER_MODES.join(' | ')}).`,
    );
  }

  if (mode === 'sandbox') {
    const environment = resolveBillingEnvironment(env);
    if (!(SANDBOX_ENVIRONMENTS as readonly string[]).includes(environment)) {
      throw new Error(
        `${PAYMENT_PROVIDER_MODE_ENV_KEY}=sandbox is refused in environment '${environment}'. ` +
          `The sandbox adapter settles INR 0 payments as paid and may run only in ` +
          `${SANDBOX_ENVIRONMENTS.join(', ')}. Set ${BILLING_ENVIRONMENT_ENV_KEY} from ` +
          'global.environment, or select a live provider.',
      );
    }
  }

  return mode;
}

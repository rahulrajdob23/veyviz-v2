/**
 * The billing test clock (pack 13 § 10).
 *
 * A three-day grace period cannot be tested by waiting three days, and a yearly renewal cannot be
 * tested at all. Every piece of billing code below asks this object for the time and never
 * `Date.now()` directly, so the whole ladder — renewal, failure, three notices, stop, pay,
 * reactivate — runs in seconds.
 *
 * THE OFFSET IS AN ENVIRONMENT CAPABILITY, NOT A FLAG ON A REQUEST. `advance()` refuses outside a
 * sandbox environment and says so; it does not silently no-op. A no-op would make a live billing
 * clock indistinguishable from a test one at the call site, which is the "config that changes
 * nothing" shape this repository keeps finding.
 */
import { SANDBOX_ENVIRONMENTS, resolveBillingEnvironment } from './payment-mode';

export type BillingClockAdvanceOutcome =
  | { status: 'advanced'; nowIso: string; offsetHours: number }
  | { status: 'refused'; reason: string };

/**
 * Guard on a single advance. Not a total cap — a test that legitimately walks a yearly renewal
 * needs ~8,760 hours, so the cap is per call and generous, and exists only to turn a fat-fingered
 * `advance(240000)` into a refusal instead of a subscription dated in the year 2054.
 */
export const BILLING_CLOCK_MAX_ADVANCE_HOURS = 24 * 400;

export class BillingClock {
  private offsetMs = 0;

  /**
   * `environment` is resolved once, at construction, from the same env var the boot guard reads.
   * Reading it per call would let a mutated `process.env` unlock the offset on a running pod.
   */
  constructor(
    private readonly environment = resolveBillingEnvironment(),
    private readonly systemNow: () => number = () => Date.now(),
  ) {}

  now(): Date {
    return new Date(this.systemNow() + this.offsetMs);
  }

  get offsetHours(): number {
    return this.offsetMs / 3_600_000;
  }

  /** True only where free money and a movable clock are both acceptable. */
  get advanceable(): boolean {
    return (SANDBOX_ENVIRONMENTS as readonly string[]).includes(this.environment);
  }

  advance(hours: number): BillingClockAdvanceOutcome {
    if (!this.advanceable) {
      return {
        status: 'refused',
        reason:
          `the billing clock cannot be advanced in environment '${this.environment}'; ` +
          `it is advanceable only in ${SANDBOX_ENVIRONMENTS.join(', ')}`,
      };
    }
    if (!Number.isFinite(hours) || hours <= 0) {
      return { status: 'refused', reason: 'advance hours must be a positive finite number' };
    }
    if (hours > BILLING_CLOCK_MAX_ADVANCE_HOURS) {
      return {
        status: 'refused',
        reason: `advance of ${hours}h exceeds the ${BILLING_CLOCK_MAX_ADVANCE_HOURS}h per-call limit`,
      };
    }

    this.offsetMs += hours * 3_600_000;
    return { status: 'advanced', nowIso: this.now().toISOString(), offsetHours: this.offsetHours };
  }
}

import { BadRequestException, Controller, UseGuards } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { stripUndeployedCompositionFields } from '@veyviz/contracts';
import {
  CATALOG_KNOWN_COMPONENTS,
  COMPONENT_STATUS_STATES,
  TenantCatalogService,
} from './catalog/tenant-catalog.service';
import { EntitlementResolutionService } from './entitlements/entitlement-resolution.service';
import { TENANCY_ERROR_CODES } from './tenancy.service';
import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';
import { MeasurementAIPlanRpc } from './entitlements/measurement-ai-plan.rpc';

type TenantScopedMessage = Partial<Record<string, unknown>>;

const COMPONENT_STATUS_STATE_VALUES: readonly string[] = Object.values(COMPONENT_STATUS_STATES);

/**
 * An ISO 8601 INSTANT: date, `T`, time, optional fractional seconds, and a mandatory `Z` or
 * `±HH:MM` offset.
 *
 * Paired with `new Date(...)`, never used alone, and neither half is redundant. `new Date(value)`
 * alone proves only that JavaScript's permissive fallback parser found SOMETHING — `'1'` becomes
 * the year 2001 and `'08/11/2026'` is read US-first — so a caller that sends a locale date gets an
 * accepted report carrying an operator timestamp nobody asked for, off the wire contract. The
 * regex alone proves only the SHAPE: `2026-13-45T99:99:99Z` matches it and is not a date. The
 * `Date` constructor rejects out-of-range TIME components in an ISO-shaped string, so between them
 * the pair makes the handler's own error message ("ISO 8601") true for the time of day.
 *
 * IT DOES NOT MAKE IT TRUE FOR THE CALENDAR, which is round 4's sol LOW 1 and is why the date is
 * captured rather than merely matched. `new Date('2026-02-30T12:00:00Z')` is NOT an Invalid Date:
 * V8 normalises it to `2026-03-02T12:00:00.000Z`. So a caller sending a day that does not exist
 * got an accepted report stamped two days later than anything it said — a plausible wrong
 * timestamp, which is worse than a rejection, and the same class as the locale date the pair was
 * built to stop. `isRealCalendarDate` below round-trips the three captured components through
 * `Date.UTC` and requires them back unchanged.
 */
const ISO_8601_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Do the captured year, month and day name a day that exists?
 *
 * Round-trip, not a table: `Date.UTC` normalises whatever it is given, so a value that survives
 * unchanged is a real date and a value that moves is not. Deliberately reads only the DATE, so an
 * offset like `+05:30` — which legitimately puts the instant on a different UTC day — is
 * unaffected and still accepted.
 *
 * Two-digit years fail closed as a by-product: `Date.UTC(50, ...)` means 1950, so `'0050-...'`
 * comes back as 1950 and is refused. Nothing in this platform reports from the first century.
 */
function isRealCalendarDate(year: string, month: string, day: string): boolean {
  const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    utc.getUTCFullYear() === Number(year) &&
    utc.getUTCMonth() === Number(month) - 1 &&
    utc.getUTCDate() === Number(day)
  );
}

/**
 * Every tenancy command whose payload `tenantId` is a CUSTOMER tenant.
 *
 * Named for its SCOPE, not for its one handler, on purpose: the six `tenancy.ai-integration.*`
 * commands (L4, `services/tenancy/src/modules/ai-integration/**`) have exactly the same problem —
 * declared in `TENANCY_OWNER_COMMANDS`, refused by `PlatformCommandGuard` before their bodies run,
 * and therefore served by nothing. They belong on THIS class, as `@MessagePattern`s, rather than on
 * a third one. Contract request l1-12.
 *
 * Use STRING LITERALS in `@MessagePattern`, never an imported constant:
 * `tools/architecture/generate-architecture-inventory.mjs` resolves a cmd only from a string
 * literal or a dotted member of an exported `*_INTERNAL_COMMANDS` const in `libs/contracts/src/`,
 * so a bare imported constant silently drops the command from the governed catalog. That is why
 * `iam.demo-access.bootstrap` and two siblings are ungoverned today.
 */
@UseGuards(TenantScopedCommandGuard)
@Controller()
export class TenantScopedCommandController {
  constructor(
    private readonly catalog: TenantCatalogService,
    private readonly entitlements: EntitlementResolutionService,
    private readonly measurementAIPlan: MeasurementAIPlanRpc,
  ) {}

  @MessagePattern({ cmd: 'tenancy.measurement-ai-plan.read-counting-tenant.v1' })
  measurementCountingTenant(@Payload() payload: Parameters<MeasurementAIPlanRpc['readCountingTenant']>[0]) {
    return this.measurementAIPlan.readCountingTenant(payload);
  }

  @MessagePattern({ cmd: 'tenancy.measurement-ai-plan.read-current.v1' })
  measurementAIPlanReadCurrent(@Payload() payload: unknown): ReturnType<MeasurementAIPlanRpc['readCurrent']> {
    return this.measurementAIPlan.readCurrent(payload);
  }

  @MessagePattern({ cmd: 'tenancy.measurement-ai-plan.read-intent.v1' })
  measurementAIPlanReadIntent(@Payload() payload: unknown): ReturnType<MeasurementAIPlanRpc['readIntent']> {
    return this.measurementAIPlan.readIntent(payload);
  }

  /**
   * The entitlement snapshot read `iam.tenant.bootstrap-roles` derives a tenant administrator's
   * permission set from (`delivery/contract-requests/l2-2.md`).
   *
   * The three refusals here are SHAPE refusals and are 400s, deliberately unlike everything the
   * service below returns. A payload that is not a pointer is a caller defect and is refused
   * identically on every retry, so IAM rethrows it unchanged and the saga stops. A pointer that IS
   * well formed but names something this control plane cannot answer for comes back as a normal
   * `unresolved` resolution carrying its own `retryable` flag — that flag is what decides whether
   * the saga re-drives, and it is the entitlement contract's judgement rather than this handler's.
   *
   * `tenantId` is the tenant's REALM (its `slug`), same as `tenancy.component-status.report` above.
   */
  @MessagePattern({ cmd: 'tenancy.entitlements.resolve' })
  async entitlementsResolve(@Payload() payload: TenantScopedMessage) {
    const tenantId = typeof payload?.tenantId === 'string' ? payload.tenantId.trim() : '';
    const planId = typeof payload?.planId === 'string' ? payload.planId.trim() : '';
    const entitlementRevision = payload?.entitlementRevision;

    if (!tenantId) {
      throw this.invalid('tenancy.entitlements.resolve requires tenantId');
    }
    if (!planId) {
      throw this.invalid('tenancy.entitlements.resolve requires planId');
    }
    if (
      typeof entitlementRevision !== 'number' ||
      !Number.isInteger(entitlementRevision) ||
      entitlementRevision < 0
    ) {
      throw this.invalid(
        'tenancy.entitlements.resolve requires entitlementRevision to be a non-negative integer',
      );
    }

    // NOT validated here, and the omission is deliberate. A missing or malformed capability is an
    // authorization refusal that `EntitlementResolutionService` owns; refusing it here would answer
    // with `tenancy_invalid_request`, telling an unauthorized caller that its request was merely
    // malformed and telling an authorized one nothing about why its read was denied.
    const entitlementReadCapability =
      typeof payload?.entitlementReadCapability === 'string'
        ? payload.entitlementReadCapability
        : undefined;

    // THE COMPOSITION FIELDS COME OFF HERE, AT THE WIRE, AND NOWHERE EARLIER.
    //
    // `EntitlementResolutionService.resolve` answers what a tenant is entitled to, and that answer
    // must be the same for every asker — the console's Plan & Features read shares it verbatim. THIS
    // is the only place that additionally knows the answer is about to be serialized to a pod which,
    // during a rolling upgrade, may still be running the previous release and holds a `.strict()`
    // snapshot schema that rejects `moduleSet`, `moduleRevision` and `capabilitySources` as unknown
    // keys — `entitlement_snapshot_malformed`, retryable, which spends a create saga's eight
    // attempts and can park a brand-new customer at `PROVISIONING_FAILED`.
    //
    // IAM reads none of the three. DELETE THIS CALL AND THE FUNCTION IN THE RELEASE AFTER THE ONE
    // THAT SHIPS IT — by then every pod tolerates unknown keys and the fields can simply flow.
    return stripUndeployedCompositionFields(
      await this.entitlements.resolve({
        tenantId,
        planId,
        entitlementRevision,
        entitlementReadCapability,
      }),
    );
  }

  /**
   * Pack 02 WI-1: a catalog consumer reports the revision it has actually observed.
   *
   * `tenantId` HERE IS THE TENANT'S REALM (its `slug`), not the aggregate UUID — see
   * `models/tenant-component-status.model.ts` for why, and contract request l1-11 for the record.
   *
   * SIX BOUNDARY CHECKS, and each one REFUSES rather than storing-and-ignoring. An accepted
   * request that changed nothing is a caller told it succeeded. Five are in this handler; the
   * sixth belongs to the writer and is rendered below, because only the writer knows the required
   * set:
   *
   * 1. `component` must be one this catalog has a surface for. An unknown name is a wiring
   *    mistake, and storing it grows the collection caller-chosen keys nobody reads.
   * 2. `state` must be from this service's own taxonomy.
   * 3. `observedRevision` must be a positive integer AND NOT EXCEED THE PUBLISHED REVISION. This
   *    is the one that matters most: without it a caller acknowledges revision 999 and
   *    fast-forwards the saga's exit condition past every revision that will ever be published.
   * 4. `reportedAt` must be an ISO 8601 instant — the grammar, a real calendar day, and something
   *    `new Date()` accepts. An Invalid Date reaches a `required: true` Date prop and becomes a
   *    mongoose cast failure (a 500 where this handler owes a 400 naming the field); a locale date
   *    that JavaScript's fallback parser DOES accept is worse, because it stores a plausible wrong
   *    timestamp instead of failing — and so is `2026-02-30`, which JavaScript silently moves to
   *    March 2. See `ISO_8601_INSTANT` and `isRealCalendarDate` above.
   * 5. The tenant must exist.
   * 6. The component must be one this deployment REQUIRES an acknowledgement from. A row for any
   *    other component is untrusted state stored for nobody today, and convergence evidence the
   *    day per-service identity lands (l1-13). Owned by `recordComponentStatus`, which holds the
   *    required set.
   *
   * `detail` is read off the payload and deliberately never persisted (model comment).
   */
  @MessagePattern({ cmd: 'tenancy.component-status.report' })
  async componentStatusReport(@Payload() payload: TenantScopedMessage) {
    const realm = typeof payload?.tenantId === 'string' ? payload.tenantId.trim() : '';
    const component = typeof payload?.component === 'string' ? payload.component.trim() : '';
    const state = typeof payload?.state === 'string' ? payload.state.trim() : '';
    const observedRevision = payload?.observedRevision;
    const reportedAtRaw = typeof payload?.reportedAt === 'string' ? payload.reportedAt : '';

    if (!CATALOG_KNOWN_COMPONENTS.includes(component)) {
      throw this.invalid(
        `tenancy.component-status.report refuses unknown component '${component}'; known components are ${CATALOG_KNOWN_COMPONENTS.join(', ')}`,
      );
    }
    if (!COMPONENT_STATUS_STATE_VALUES.includes(state)) {
      throw this.invalid(
        `tenancy.component-status.report refuses state '${state}'; expected one of ${COMPONENT_STATUS_STATE_VALUES.join(', ')}`,
      );
    }
    if (
      typeof observedRevision !== 'number' ||
      !Number.isInteger(observedRevision) ||
      observedRevision < 1
    ) {
      throw this.invalid(
        'tenancy.component-status.report requires observedRevision to be a positive integer',
      );
    }
    const reportedAt = new Date(reportedAtRaw);
    const shape = ISO_8601_INSTANT.exec(reportedAtRaw);
    if (
      !shape ||
      Number.isNaN(reportedAt.getTime()) ||
      !isRealCalendarDate(shape[1], shape[2], shape[3])
    ) {
      throw this.invalid(
        'tenancy.component-status.report requires reportedAt as an ISO 8601 timestamp',
      );
    }
    if (!(await this.catalog.tenantExists(realm))) {
      throw this.invalid(`tenancy.component-status.report refuses unknown tenant realm '${realm}'`);
    }
    const published = await this.catalog.currentRevision();
    if (observedRevision > published) {
      throw this.invalid(
        `tenancy.component-status.report refuses observedRevision ${observedRevision}; the published catalog revision is ${published}`,
      );
    }

    const outcome = await this.catalog.recordComponentStatus({
      tenantId: realm,
      component,
      observedRevision,
      state,
      reportedAt,
    });
    // SIXTH REFUSAL, and the one that keeps this command from leaving residue. The writer refuses a
    // component nothing is required to hear from; returning that as a 200 with `outcome: 'refused'`
    // would be the accept-and-ignore the other five exist to forbid, so it is a 400 that names why.
    if (outcome === 'refused') {
      throw this.invalid(
        `tenancy.component-status.report refuses component '${component}': no component is required ` +
          'to acknowledge a catalog revision on this deployment, so an acknowledgement would be ' +
          'untrusted state stored for nobody, and untrusted state stored today is convergence ' +
          'evidence the day per-service identity lands — contract request l1-13',
      );
    }
    return { tenantId: realm, component, observedRevision, state, outcome };
  }

  private invalid(message: string): BadRequestException {
    return new BadRequestException({ code: TENANCY_ERROR_CODES.invalidRequest, message });
  }
}

import {
  planCatalogueSchema,
  type PlanCatalogue,
  type PlanCatalogueEntry,
} from '@veyviz/contracts';

/**
 * The plan catalogue this deployment serves — the ONLY authority anywhere in this repository for
 * what a customer's plan entitles them to.
 *
 * IT IS EMPTY UNLESS AN OPERATOR SUPPLIES ONE, AND THAT IS A MEASURED STATEMENT ABOUT THE TREE
 * RATHER THAN A PLACEHOLDER. No plan data exists in this repository: `pack-13` §3 says a plan is
 * "data, not code: seeded, versioned, editable only by `platform.entitlements.manage` through the
 * operator portal", `libs/contracts/src/billing-entitlements.ts` says "No catalogue entries are
 * seeded here" and names D10/D11/D13 as still-open owner inputs, and the launch table in §3 carries
 * plan NAMES with no capability list and no price. A catalogue seeded in source here would be an
 * invented plan handed to a real customer, which is the one thing
 * `services/iam/src/domain/tenant-role-bootstrap.service.ts` forbids twice in its own header.
 *
 * SO IT IS CONFIGURATION, NOT A SOURCE CONSTANT, and the difference from
 * `CATALOG_REQUIRED_COMPONENTS` — which is deliberately a source constant on the argument that "a
 * knob that changes behaviour with no code change is exactly how a required acknowledgement becomes
 * optional in one cell and nobody notices" — is the difference between POLICY and DATA. That list
 * decides how this service behaves and must be identical in every cell. A plan catalogue is
 * customer commercial data: pack 13 §3's `publiclyListed: false` negotiated plans exist precisely
 * so one cell can carry a plan another does not, and nothing in a shared source file can express
 * that.
 *
 * IT IS STILL NOT THE END STATE. The portal-editable, versioned, per-plan-immutable catalogue is
 * pack 13 WI-1 and belongs in a store with an operator write path; this is the smallest thing that
 * is true today, and it refuses rather than inventing when it is unset. See contract request
 * `l1-16.md`.
 */
export const PLAN_CATALOGUE = 'TENANCY_PLAN_CATALOGUE';

/** No plans. Every entitlement read then resolves `unresolved`, and no role is ever written. */
export const EMPTY_PLAN_CATALOGUE: PlanCatalogue = [];

/**
 * Parse `TENANCY_PLAN_CATALOGUE` and REFUSE TO START on anything that is not a valid catalogue.
 *
 * Fail-loud rather than fail-quiet, and the choice matters more here than it looks. A malformed
 * catalogue treated as "no plans" is indistinguishable at every downstream read from a cell nobody
 * has configured yet: every customer resolves `unresolved`, every `iam.tenant.bootstrap-roles`
 * refuses, and the operator who pasted a JSON value with a trailing comma is told the plan does not
 * exist rather than that their value did not parse. A pod that will not start says which.
 *
 * Unset and empty-string are NOT errors: they are the state of every cell today, and a service that
 * refused to boot without a catalogue would take tenancy down for a gap that predates it.
 */
export function resolvePlanCatalogue(env: NodeJS.ProcessEnv = process.env): PlanCatalogue {
  const raw = env[PLAN_CATALOGUE]?.trim();
  if (!raw) return EMPTY_PLAN_CATALOGUE;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `${PLAN_CATALOGUE} is not valid JSON: ${error instanceof Error ? error.message : 'parse failed'}`,
    );
  }

  const catalogue = planCatalogueSchema.safeParse(parsed);
  if (!catalogue.success) {
    // The issue paths, not the values: a catalogue entry carries prices and commercial terms, and
    // this message reaches a pod log an operator reads. Paths say which field is wrong without
    // reprinting the plan.
    const where = catalogue.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    throw new Error(`${PLAN_CATALOGUE} is not a valid plan catalogue: ${where}`);
  }
  return catalogue.data;
}

/** The catalogue entry for a plan, or `undefined` — never a substitute, never a default. */
export function findPlan(catalogue: PlanCatalogue, planId: string): PlanCatalogueEntry | undefined {
  return catalogue.find((entry) => entry.planId === planId);
}

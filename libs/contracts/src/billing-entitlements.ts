import { z } from 'zod';

/** Catalogue ids are validated slugs and branded after parsing, never arbitrary strings. */
export const planIdSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
  .brand<'PlanId'>();

export type PlanId = z.infer<typeof planIdSchema>;

export const entitlementKeySchema = z
  .string()
  .trim()
  .min(3)
  .max(128)
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/)
  .brand<'EntitlementKey'>();

export type EntitlementKey = z.infer<typeof entitlementKeySchema>;

/**
 * THE BASE TOOLS. Owner decision D15b, 2026-08-19, in his own words: "drawing is not a feature that
 * depends on a purchase or features like analytics, lpr, watchlist, forensics etc. its an
 * independent tool".
 *
 * Every tenant holds these on every plan with any module set, so they are a CONSTANT in the
 * resolver rather than a row in any plan or any composition. That is the whole point: a list an
 * operator can edit is a list an operator can withhold, and D15b says "a fence that withholds them
 * is a defect, not a tier". They are unioned in below where nothing — not a tier, not a module set,
 * not the absence of a grant — can subtract them.
 *
 * WHAT IS IN AND WHY, each traced to a ruling rather than to taste:
 *  - `site-topology` carries `/admin/tools/drawing` and the zone/polygon/ai-rule keys. This is the
 *    id D15b is actually about; the rest of the list is here because D15b's own consequence chain
 *    ("the ALERT a crossed rule raises is base product") and BILL-001's every-tier row ("Live wall,
 *    Alerts, Recordings, Cameras & Sites, mobile app") name them.
 *  - `platform-core` is sign-in and health. Without it nobody reaches anything.
 *  - `dashboard` carries route "/" — the product's home page. A tenant without it lands nowhere.
 *  - `admin-iam` is the tenant administering its own staff. A customer who cannot bind a role
 *    cannot onboard anybody; that was measured live on `mangoplantation`.
 *
 * WHAT IS DELIBERATELY OUT: `analytics`, `lnpr`, `watchlist`, `forensics`, `reports`,
 * `integrations`. D15b is explicit that drawing is NOT inside `analytics` — "an earlier framing of
 * this question offered that reading and the owner rejected it". `analytics` stays the analytics
 * SCREENS built on stored measurements.
 *
 * THIS LIST IS A MIRROR OF `libs/shared/src/domain/capability-pack-catalog.ts` AND CANNOT IMPORT
 * IT: `libs/contracts` declares no dependency on `@veyviz/shared` (its package.json lists `zod` and
 * nothing else), and adding one to reach a string array would couple every contract consumer to the
 * shared domain package. The two are held together by
 * `tools/deploy/tenancy-plan-catalogue.test.mjs`, which already reads both files as text and is the
 * existing seam for exactly this class of mirror.
 */
export const BASE_TOOL_CAPABILITIES = [
  'platform-core',
  'dashboard',
  'alerts',
  'live-video',
  'recordings',
  'site-topology',
  'admin-iam',
] as const;

export type BaseToolCapability = (typeof BASE_TOOL_CAPABILITIES)[number];

export const cameraHourWindowSchema = z
  .object({
    unit: z.enum(['day', 'month', 'year']),
    count: z.number().int().positive(),
  })
  .strict();

/** Camera cost is representable only as camera-hours. Camera count is intentionally absent. */
export const cameraHoursAllowanceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('capped'),
      hours: z.number().nonnegative().finite(),
      window: cameraHourWindowSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('unlimited'),
      window: cameraHourWindowSchema,
    })
    .strict(),
]);

export type CameraHoursAllowance = z.infer<typeof cameraHoursAllowanceSchema>;

export const entitlementSetSchema = z
  .object({
    capabilities: z.array(entitlementKeySchema),
    cameraHours: cameraHoursAllowanceSchema,
  })
  .strict();

export type EntitlementSet = z.infer<typeof entitlementSetSchema>;

export const paymentCurrencySchema = z.enum(['INR', 'USD']);

export type PaymentCurrency = z.infer<typeof paymentCurrencySchema>;

/**
 * The AI services a camera can be billed for, one id per row of the owner's rate card
 * (pack 13, "THE PRICING MODEL — usage-based per camera").
 *
 * INVENTED VOCABULARY, declared as such. `libs/shared/src/domain/` and `libs/contracts/` were
 * searched first and carry no per-camera AI service enum: `alert-type.ts` names ALERT kinds
 * (`intrusion`, `lnpr_detection`, `lpr_monitored_vehicle`), `service-pack-catalog.ts` names
 * DEPLOYMENT packs (`lnpr`, `analytics`, `watchlist`), and neither is the thing a camera is
 * billed for. Two spellings are borrowed rather than coined so a third does not appear:
 * `intrusion` from `alert-type.ts:215` and `lpr` from `observability-boundary.ts:73-74`.
 *
 * `motion_intrusion` is ONE id because the owner priced "Motion + Intrusion" as ONE row at ₹250.
 * Two ids would let a camera running the row the owner priced once be billed twice.
 */
export const billableAiServiceSchema = z.enum([
  'motion_intrusion',
  'face_recognition',
  'tracking',
  'lpr',
]);

export type BillableAiService = z.infer<typeof billableAiServiceSchema>;

/** Per camera, a storage choice rather than an AI service, so it carries no rate of its own. */
export const recordingModeSchema = z.enum(['full_event', 'images_only']);

export type RecordingMode = z.infer<typeof recordingModeSchema>;

export const perCameraAiRateSchema = z
  .object({
    service: billableAiServiceSchema,
    /**
     * Strictly positive. A service the plan does not offer is expressed by ABSENCE from the rate
     * card, never by a zero here — a zero would silently bill Number-plate at nothing on
     * `starter` instead of refusing it.
     */
    unitPriceMinor: z.number().int().positive(),
  })
  .strict();

export type PerCameraAiRate = z.infer<typeof perCameraAiRateSchema>;

/**
 * ONE MODULE'S PRICE LINE. Owner decision D15, 2026-08-19: modules are "sellable feature packs,
 * à-la-carte on any tier, each with its own price line in the versioned rate card".
 *
 * `module` is a capability-pack id — D15 says module keys "map 1:1 onto the existing capability-pack
 * catalog", so there is no second vocabulary to keep in step. `entitlementKeySchema` is reused for
 * exactly that reason: a module id and the capability id it grants are the same string, and a
 * separate `moduleIdSchema` would be a way for the two to diverge.
 *
 * `unitPriceMinor` is strictly positive, copying `perCameraAiRateSchema`'s discipline verbatim and
 * for the same reason: A MODULE THIS PLAN DOES NOT SELL IS EXPRESSED BY ABSENCE FROM THE LIST,
 * never by a zero here. A zero would read as "free" on an invoice and as "offered" to the console's
 * price preview, which is how a module gets composed onto a customer and billed at nothing.
 *
 * PER MONTH, on every cadence — the same basis `perCameraAiRates` uses, because a yearly customer
 * agreed to the same rate card as a monthly one and the term multiplier is applied once, at the
 * end, by `computeSubscriptionCharge`.
 */
export const planModuleRateSchema = z
  .object({
    module: entitlementKeySchema,
    unitPriceMinor: z.number().int().positive(),
  })
  .strict();

export type PlanModuleRate = z.infer<typeof planModuleRateSchema>;

/**
 * The usage-billing block. OPTIONAL on the catalogue entry: a catalogue seeded before this change
 * must still parse, because the tenancy service refuses to boot on a catalogue it cannot parse and
 * one is about to be deployed without these fields.
 */
export const planUsageBillingSchema = z
  .object({
    /**
     * A published rate card is immutable; repricing publishes a NEW version, and a subscription is
     * billed against the version it pinned (pack 13, "REPRICING"). This field makes the version
     * expressible. `computeSubscriptionCharge` takes the pinned version as an INPUT and refuses a
     * mismatch, so the renewal clock that moves a subscription from one version to the next can be
     * built on top of this function without changing it.
     */
    rateCardVersion: z.number().int().positive(),
    /**
     * The plan's offer. Only the services this plan sells appear; the rest are absent.
     *
     * An ARRAY of rows rather than a `z.record(billableAiServiceSchema, …)` for three reasons that
     * are properties of the array, not of Zod: a published rate card has a stable printed ORDER and
     * an array keeps it, so two invoices for the same card list their line items the same way; a
     * DUPLICATE row is visible and is refused below, where a record would silently keep the last
     * write and bill the wrong rate; and array order survives JSON serialization, where object key
     * order does not — RFC 8259 defines a JSON object as an UNORDERED collection, so nothing in the
     * interchange format obliges a producer or a parser to preserve it. That is a claim about JSON
     * only: BSON documents ARE ordered, and MongoDB preserves field order on a normal write.
     *
     * A CORRECTION, recorded rather than quietly dropped: this lane's own reasoning for the array
     * once claimed Zod 3 types `z.record(z.enum([...]), …)` as a TOTAL `Record<K, V>` while accepting
     * partial objects at runtime. That is FALSE — Zod 3 infers a PARTIAL record for enum keys, so
     * there is no total-type/runtime-partial mismatch to avoid. The array is still right; the reason
     * above is the true one.
     */
    perCameraAiRates: z.array(perCameraAiRateSchema).min(1),
    /**
     * THE MODULE OFFER — which modules this plan sells and at what monthly price (D15).
     *
     * IT LIVES INSIDE THE RATE CARD RATHER THAN BESIDE IT, and that placement is the whole of the
     * versioning story. D15 requires module prices to be "in the versioned rate card"; putting the
     * rows here makes them versioned by `rateCardVersion` structurally, pinned by the
     * subscription's `pinnedRateCardVersion` through the check `computeSubscriptionCharge` already
     * makes, and immutable-on-publish by the same rule as every other row. A `modules` array at the
     * top of the plan entry would have needed a second version counter or a cross-field rule
     * saying which one governs it — a new versioning mechanism, which D15 does not ask for and
     * which is one more thing to get out of step.
     *
     * OPTIONAL, like `usageBilling` itself: neither seeded plan carries a rate card today, so an
     * absent list means "this plan sells no modules", which is the true statement about every plan
     * that exists. `.min(1)` is deliberately NOT applied — a rate card that prices cameras and
     * sells no modules is a real thing, and forcing a placeholder row is how a zero-priced module
     * gets typed.
     *
     * WHAT THIS LIST IS NOT: it is not the fence on what a TENANT may hold. The offer is what a
     * plan SELLS; the composition is what a customer BOUGHT, and it lives on the tenant aggregate
     * (`services/tenancy/src/models/tenant.model.ts`, `moduleSet`) because D15 has the operator
     * composing per CUSTOMER while `planCatalogueSchema` refuses a duplicate `planId` — expressing
     * a composition per plan would need one plan row per composition. `resolveEntitlementSnapshot`
     * therefore does NOT require a held module to appear here: every tenant migrated onto explicit
     * modules already paid for its features under the old tier price, and refusing them for want
     * of a price line that nobody has published yet would take working screens off paying
     * customers.
     *
     * NOTHING BILLS THESE ROWS YET, AND THAT IS SAID PLAINLY RATHER THAN IMPLIED.
     * `computeSubscriptionCharge` does not read `modules` and does not take a module set as input:
     * today a composed module is invoiced at nothing. That is correct for today — no plan sells a
     * module (neither seeded plan carries a rate card at all), every existing customer holds their
     * modules through the recorded D15 migration, and those were already paid for under the old
     * tier price. It stops being correct the day an operator SELLS a module, which is the day D15's
     * "Plan & Features" console screen ships. What is missing is not code but a ruling: whether a
     * module added mid-term is prorated against the remaining term, charged whole, or effective at
     * next renewal. D15 says "changes versioned and effective per the repricing rules" and the
     * repricing section rules on RATE CARD changes, not on composition changes. Inventing one here
     * would be pricing policy nobody approved — the same refusal `computeMonthlyCharge` already
     * makes for the yearly cadence.
     */
    modules: z.array(planModuleRateSchema).optional(),
    /**
     * The customer-facing statement of the floor ("2-camera minimum"). It is deliberately NOT an
     * input to the arithmetic: the owner priced the floor directly, and that price already lives on
     * `commercialTerms.amountMinor`. Deriving one from the other would break the moment a
     * negotiated plan has a floor that is not a whole multiple of its cheapest rate.
     */
    minBillableCameras: z.number().int().nonnegative(),
    recordingRetentionDays: z.number().int().positive(),
    recordingModes: z.array(recordingModeSchema).min(1),
  })
  .strict()
  .superRefine((usage, context) => {
    const seenService = new Set<string>();
    usage.perCameraAiRates.forEach((rate, index) => {
      if (seenService.has(rate.service)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate rate card service: ${rate.service}`,
          path: ['perCameraAiRates', index, 'service'],
        });
      }
      seenService.add(rate.service);
    });
    // Same rule, same reason as the services above: two rows for one module is two prices, and a
    // silent last-write-wins would invoice whichever the serializer happened to keep.
    const seenModule = new Set<string>();
    (usage.modules ?? []).forEach((rate, index) => {
      if (seenModule.has(rate.module)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate rate card module: ${rate.module}`,
          path: ['modules', index, 'module'],
        });
      }
      seenModule.add(rate.module);
    });
    const seenMode = new Set<string>();
    usage.recordingModes.forEach((mode, index) => {
      if (seenMode.has(mode)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate recording mode: ${mode}`,
          path: ['recordingModes', index],
        });
      }
      seenMode.add(mode);
    });
  });

export type PlanUsageBilling = z.infer<typeof planUsageBillingSchema>;

/**
 * Schema only. No catalogue entries are seeded here: Free AI contents, renewal windows and GST
 * treatment remain required owner inputs (D10, D11 and D13 respectively).
 */
export const planCatalogueEntrySchema = z
  .object({
    planId: planIdSchema,
    catalogueRevision: z.number().int().positive(),
    displayName: z.string().trim().min(1),
    entitlements: entitlementSetSchema,
    // Explicit plan AI inclusion covers all tenant-owned cameras; omission is unresolved.
    aiIncluded: z.boolean().optional(),
    /**
     * Additive and optional on purpose — see `planUsageBillingSchema`. A plan without it is a plan
     * whose bill is not computed from usage, and `computeSubscriptionCharge` refuses it rather than
     * inventing a rate card.
     */
    usageBilling: planUsageBillingSchema.optional(),
    commercialTerms: z
      .object({
        billingCadence: z.enum(['none', 'monthly', 'yearly']),
        /**
         * THE MONTHLY FLOOR, IN MINOR UNITS, ON EVERY CADENCE — not the price of one cadence
         * period. Pack 13 §3 calls it the "Monthly floor" (₹500 starter, ₹2,500 business) and
         * `render-greenfield-target-profile.mjs` renders the same statement above the seeded
         * catalogue. `computeSubscriptionCharge` floors ONE MONTH here and then multiplies by the
         * term, so a `yearly` plan carries ₹500 in this field and bills ₹5,000, never ₹50,000.
         *
         * The rule used to live in this comment ALONE, which is how a future seed could put the
         * year's price here, bill ten times over, and pass every gate green — a comment is not a
         * constraint. `amountBasis` below now makes it representable at the one cadence where the
         * two readings differ.
         */
        amountMinor: z.number().int().nonnegative(),
        /**
         * REQUIRED ON `yearly`, and refused-by-omission there — see the superRefine below.
         *
         * `amountMinor` is a monthly floor on every cadence, and on `monthly` there is no second
         * reading to confuse it with. On `yearly` there is: ₹500 could be the month's floor or the
         * year's price, and the two differ by 10x on a real customer's card. So a yearly plan has
         * to SAY which, and the only thing it is allowed to say is the rule this schema implements.
         * A seed that means the year's price cannot express it, which is the point: it has to come
         * back and ask rather than quietly bill ten times over.
         *
         * NOT required on `monthly` or `none`, deliberately. Making it universal would be the
         * better shape and it is blocked, not forgotten: two plan fixtures in `services/tenancy`
         * would have to change and `services/**` is outside this lane. Recorded in `l0-1.md`.
         *
         * The ideal fix is a RENAME of `amountMinor` to `monthlyFloorMinor`, which needs no literal
         * at all because the field would say it. Same blocker, same two files.
         */
        amountBasis: z.literal('monthly_floor').optional(),
        currency: paymentCurrencySchema,
        gstInvoicing: z
          .object({
            treatment: z.enum(['inclusive', 'exclusive', 'not_applicable']),
            rateBasisPoints: z.number().int().nonnegative(),
            invoicePolicyRef: z.string().trim().min(1),
          })
          .strict(),
      })
      .strict(),
    renewalFailurePolicy: z
      .object({
        /**
         * Billing owner applies grace/degradation clocks to subscription bounds; outside those
         * bounds this resolver consumes the owner's explicit degraded entitlements.
         */
        resolution: z.literal('captured_for_later_billing_lifecycle_lane'),
        gracePeriodHours: z.number().nonnegative().finite(),
        degradationWindowHours: z.number().nonnegative().finite(),
        degradedEntitlements: entitlementSetSchema,
      })
      .strict(),
  })
  .strict()
  .superRefine((entry, context) => {
    if (
      entry.commercialTerms.billingCadence === 'none' &&
      entry.entitlements.cameraHours.kind !== 'capped'
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'billing cadence none requires capped camera-hours',
        path: ['entitlements', 'cameraHours', 'kind'],
      });
    }

    if (
      entry.commercialTerms.billingCadence === 'yearly' &&
      entry.commercialTerms.amountBasis !== 'monthly_floor'
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "a yearly plan must declare amountBasis 'monthly_floor': amountMinor is the MONTHLY floor and a year's price left here bills ten times over",
        path: ['commercialTerms', 'amountBasis'],
      });
    }

    // Lapsing must never GAIN a customer anything: the degraded set is a SUBSET of what they had
    // while paying, never a superset of it.
    //
    // THE BASE TOOLS COUNT AS "WHAT THEY HAD" (D15b). Before modules, the plan's capability list
    // WAS everything a paying customer held, so comparing against it alone was the whole rule.
    // Under D15 the plan carries tier attributes only and the base tools arrive in the resolver, so
    // comparing against the plan alone would refuse a catalogue that degrades to `platform-core` —
    // which is the pay-only sign-in BILL-001 requires and which every seeded plan uses. The rule
    // this widening does NOT weaken is the one it was written for: a module id here (`lnpr`,
    // `analytics`, `forensics`) is in neither set and is still refused, so lapsing still cannot buy
    // a screen. The customer's own module set is deliberately not consulted — this is a rule about
    // the catalogue, which is written once for every tenant on the plan.
    const granted = new Set<string>([
      ...BASE_TOOL_CAPABILITIES,
      ...entry.entitlements.capabilities,
    ]);
    entry.renewalFailurePolicy.degradedEntitlements.capabilities.forEach((capability, index) => {
      if (!granted.has(capability)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `degraded capability is absent from the plan: ${capability}`,
          path: ['renewalFailurePolicy', 'degradedEntitlements', 'capabilities', index],
        });
      }
    });

    const hoursGain = degradedHoursGain(
      entry.entitlements.cameraHours,
      entry.renewalFailurePolicy.degradedEntitlements.cameraHours,
    );
    if (hoursGain) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: hoursGain,
        path: ['renewalFailurePolicy', 'degradedEntitlements', 'cameraHours'],
      });
    }
  });

export type PlanCatalogueEntry = z.infer<typeof planCatalogueEntrySchema>;

/**
 * Why the degraded set is constrained HERE and not only in the deploy gate.
 *
 * `tools/deploy/tenancy-plan-catalogue.test.mjs` already refuses a degraded capability the plan does
 * not otherwise grant — but it only reads ONE file. The catalogue actually reaches the product
 * through the `TENANCY_PLAN_CATALOGUE` environment variable
 * (`services/tenancy/src/entitlements/plan-catalogue.ts`), validated by `planCatalogueSchema` and
 * nothing else, so a hand-edited ConfigMap or a future operator-facing plan editor faces the schema
 * with no gate in front of it. Measured before this was added: a plan granting `platform-core` and
 * capped-0 hours while degrading to `['platform-core','lnpr','reports','forensics']` and UNLIMITED
 * hours parsed `success: true` — lapsing would have handed the customer Number-plate, reports,
 * forensics and uncapped cameras for not paying.
 */
function degradedHoursGain(
  active: CameraHoursAllowance,
  degraded: CameraHoursAllowance,
): string | null {
  if (active.kind === 'unlimited') return null;
  if (degraded.kind === 'unlimited') {
    return 'degraded camera-hours are unlimited but the plan is capped';
  }
  /**
   * ZERO IS A SUBSET OF EVERY ALLOWANCE, IN EVERY WINDOW, so it is admitted before the window rule
   * below can reach it. No hours is no hours whether it is written per day, per month or per year;
   * there is nothing for a common unit to protect.
   *
   * Stated as its own rule because refusing it was a live hazard rather than a strict-but-harmless
   * rule. `0 hours a day` is an ordinary way to write "nothing while you are lapsed" against a
   * plan capped by the month, and this catalogue is validated at tenancy STARTUP
   * (`services/tenancy/src/entitlements/plan-catalogue.ts`) — so one plan an operator could
   * reasonably type would have refused the whole catalogue and denied every customer in the cell
   * access, to prevent a lapsed customer from gaining nothing.
   */
  if (degraded.hours === 0) return null;
  /**
   * Refused rather than converted, for NON-ZERO hours. 100 hours a month against 100 hours a DAY is
   * a thirtyfold increase dressed as an equal number, and a unit converter here would be arithmetic
   * nobody asked for on a path that has no cross-window plan to serve. Both seeded plans state the
   * same window on both sides.
   */
  if (!sameWindow(active.window, degraded.window)) {
    return `degraded camera-hours use window ${degraded.window.count} ${degraded.window.unit}, the plan uses ${active.window.count} ${active.window.unit}; state the plan's window so the two can be compared`;
  }
  if (degraded.hours > active.hours) {
    return `degraded camera-hours (${degraded.hours}) exceed the plan's cap (${active.hours})`;
  }
  return null;
}

export const planCatalogueSchema = z
  .array(planCatalogueEntrySchema)
  .superRefine((entries, context) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.planId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate planId: ${entry.planId}`,
          path: [index, 'planId'],
        });
      }
      seen.add(entry.planId);
    });
  });

export type PlanCatalogue = z.infer<typeof planCatalogueSchema>;

/** Subscription bounds are owner data and are enforced again by this resolver. */
export const effectiveEntitlementSubscriptionSchema = z
  .object({
    subscriptionId: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    planId: planIdSchema,
    source: z.enum(['paid', 'trial']),
    billingCadence: z.enum(['monthly', 'yearly']),
    effectiveEntitlements: entitlementSetSchema,
    effectiveFrom: z.string().datetime(),
    effectiveUntil: z.string().datetime().nullable(),
  })
  .strict();

export type EffectiveEntitlementSubscription = z.infer<
  typeof effectiveEntitlementSubscriptionSchema
>;

/** Grant shape can add capabilities/hours; it has no removal operation. */
export const operatorEntitlementGrantSchema = z
  .object({
    grantId: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    sequence: z.number().int().positive(),
    issuedBy: z.string().trim().min(1),
    issuedAt: z.string().datetime(),
    reason: z.string().trim().min(1),
    validity: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('bounded'), expiresAt: z.string().datetime() }).strict(),
      z.object({ kind: z.literal('perpetual'), authorityPolicyRef: z.string().min(1) }).strict(),
    ]),
    addCapabilities: z.array(entitlementKeySchema),
    addCameraHours: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('none') }).strict(),
      z.object({ kind: z.literal('add'), hours: z.number().positive().finite() }).strict(),
      z.object({ kind: z.literal('unlimited') }).strict(),
    ]),
  })
  .strict();

export type OperatorEntitlementGrant = z.infer<typeof operatorEntitlementGrantSchema>;

/** A materialized append-only log: stable ids and strictly increasing persisted sequence. */
export const operatorEntitlementGrantLogSchema = z
  .array(operatorEntitlementGrantSchema)
  .superRefine((grants, context) => {
    const ids = new Set<string>();
    let previousSequence = 0;
    grants.forEach((grant, index) => {
      if (ids.has(grant.grantId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate grantId: ${grant.grantId}`,
          path: [index, 'grantId'],
        });
      }
      if (grant.sequence <= previousSequence) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'grant sequence must be strictly increasing',
          path: [index, 'sequence'],
        });
      }
      ids.add(grant.grantId);
      previousSequence = grant.sequence;
    });
  });

export type OperatorEntitlementGrantLog = Readonly<
  z.infer<typeof operatorEntitlementGrantLogSchema>
>;

/** Hold shape can remove/cap only; it has no addition operation. */
export const complianceEntitlementHoldSchema = z
  .object({
    holdId: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    reason: z.string().trim().min(1),
    removeCapabilities: z.array(entitlementKeySchema),
    cameraHoursRestriction: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('none') }).strict(),
      z
        .object({
          kind: z.literal('cap'),
          hours: z.number().nonnegative().finite(),
          window: cameraHourWindowSchema,
        })
        .strict(),
      z.object({ kind: z.literal('suspend') }).strict(),
    ]),
  })
  .strict();

export type ComplianceEntitlementHold = z.infer<typeof complianceEntitlementHoldSchema>;

export type EntitlementReadSource =
  | 'resolver_input'
  | 'plan_catalogue'
  | 'subscription'
  | 'operator_grants'
  | 'compliance_holds';

export type EntitlementRead<T> =
  | { status: 'resolved'; value: T }
  | {
      status: 'unresolved';
      source: EntitlementReadSource;
      reason: string;
      retryable: boolean;
    };

function entitlementReadSchema<T extends z.ZodTypeAny, S extends EntitlementReadSource>(
  source: S,
  value: T,
) {
  return z.discriminatedUnion('status', [
    z.object({ status: z.literal('resolved'), value }).strict(),
    z
      .object({
        status: z.literal('unresolved'),
        source: z.literal(source),
        reason: z.string().trim().min(1),
        retryable: z.boolean(),
      })
      .strict(),
  ]);
}

/**
 * One input shape, different data: Free has no effective subscription; monthly/yearly and trial
 * have one; comped access is an additive grant and may coexist with a payer.
 */
export const entitlementResolverInputSchema = z
  .object({
    tenantId: z.string().trim().min(1),
    /**
     * The revision of the tenant's entitlement state this resolution answers for, echoed onto the
     * snapshot below.
     *
     * It is an INPUT rather than something the resolver derives, because the resolver is a pure
     * function and the revision belongs to the single writer of the tenant aggregate
     * (`services/tenancy/src/models/tenant.model.ts`, `entitlementRevision`). Required, not
     * optional: a producer that cannot state which revision it read cannot produce a resolved
     * snapshot at all, which is what makes the consumer's equality check meaningful.
     */
    entitlementRevision: z.number().int().nonnegative(),
    /** UTC-only billing clock: numeric offsets such as +05:30 and zone-less forms are refused. */
    evaluatedAt: z.string().datetime(),
    plan: entitlementReadSchema('plan_catalogue', planCatalogueEntrySchema),
    subscription: entitlementReadSchema(
      'subscription',
      effectiveEntitlementSubscriptionSchema.nullable(),
    ),
    operatorGrants: entitlementReadSchema('operator_grants', operatorEntitlementGrantLogSchema),
    complianceHolds: entitlementReadSchema(
      'compliance_holds',
      z.array(complianceEntitlementHoldSchema),
    ),
    /**
     * THE CUSTOMER'S MODULE COMPOSITION (D15) — the capability-pack ids this customer bought,
     * à-la-carte, on whatever tier they are on.
     *
     * REQUIRED, and required for the same reason `entitlementRevision` is: a producer that cannot
     * state which modules the tenant holds cannot produce a resolved snapshot at all. An optional
     * field defaulting to `[]` would let a caller that forgot to read the aggregate resolve a
     * customer down to base tools and tier attributes, silently, with a green `status: 'resolved'`
     * — the failure would look exactly like a customer who bought nothing.
     *
     * The resolver does NOT check these against the capability-pack catalogue, because it cannot:
     * `libs/contracts` has no dependency on `@veyviz/shared`. `services/tenancy` does, and refuses
     * a module id that is not a sellable pack — by name, non-retryably, in
     * `EntitlementResolutionService.resolve`, using `entitlements/tenant-modules.ts`.
     *
     * CORRECTED: this comment used to say the refusal happened "at the WRITE". It did not, and no
     * operator write path exists yet — D15's "Plan & Features" console screen is unmerged. A
     * comment asserting the opposite of what ships is this repository's recorded recurring defect,
     * so the correction is written out rather than quietly swapped. The console lane must call
     * `unsellableModules` at its write as well; that is the message for the person who typed the
     * id, and the refusal above is the backstop behind it.
     */
    moduleSet: z.array(entitlementKeySchema),
    /**
     * The revision of the module composition this resolution answers for, echoed onto the snapshot
     * exactly as `entitlementRevision` is. Separate from `entitlementRevision` because the two move
     * for different reasons and a console that has just changed the module set needs to know
     * whether the snapshot it is looking at includes the change.
     */
    moduleRevision: z.number().int().nonnegative(),
    /** Required authority input for expiring grants. Empty denies every bounded-grant issuer. */
    boundedGrantIssuerIds: z.array(z.string().trim().min(1)),
    /** D12 required authority input. Empty denies every perpetual-grant issuer. */
    perpetualGrantIssuerIds: z.array(z.string().trim().min(1)),
  })
  .strict();

export type EntitlementResolverInput = z.infer<typeof entitlementResolverInputSchema>;

/**
 * WHERE ONE CAPABILITY CAME FROM. D15's console requirement — the customer detail page's "Plan &
 * Features" — has to say WHY a customer holds a screen, and "lpr because they bought the module" and
 * "lpr because a super-admin gifted it until 2027-03-01" are different sentences with different
 * buttons under them. Without this the console can only render a flat list and an operator cannot
 * tell a sale from a comp.
 *
 * A DISCRIMINATED UNION rather than a string, so a renderer cannot mistake one origin for another
 * and a new origin is a compile error at every switch rather than an unmatched string.
 *
 * `grant` carries `expiresAt: null` for a perpetual grant. Null rather than an absent key so the
 * console renders "no expiry" from a value it read, never from a key it failed to find.
 */
export const entitlementCapabilityOriginSchema = z.discriminatedUnion('kind', [
  /** D15b. Held by every tenant on every plan; nothing can compose it away. */
  z.object({ kind: z.literal('base_tool') }).strict(),
  /** The plan's own capability list, which under D15 carries capacity and service level only. */
  z.object({ kind: z.literal('tier_attribute'), planId: planIdSchema }).strict(),
  /** The customer bought this module. */
  z.object({ kind: z.literal('module') }).strict(),
  /** An active subscription's effective set stood in for the plan's tier attributes. */
  z.object({ kind: z.literal('subscription'), subscriptionId: z.string().min(1) }).strict(),
  /**
   * The customer has lapsed and this is the degraded, pay-only surface (BILL-001). Named as its own
   * origin because "you hold /billing because you stopped paying" is the one sentence an operator
   * fielding "why can I not see anything" actually needs.
   */
  z.object({ kind: z.literal('degraded') }).strict(),
  /** A super-admin grant (D12), module-scoped under D15. */
  z
    .object({
      kind: z.literal('grant'),
      grantId: z.string().min(1),
      expiresAt: z.string().datetime().nullable(),
    })
    .strict(),
]);

export type EntitlementCapabilityOrigin = z.infer<typeof entitlementCapabilityOriginSchema>;

/**
 * One capability and every reason it is in the resolved set. `origins` is a LIST, not one value:
 * `lnpr` bought as a module AND gifted by a grant is two true statements, and dropping either one
 * makes the console show a customer losing a screen on grant expiry when they will not, or keeping
 * one when they will.
 *
 * In resolution order — base tools, then tier/subscription, then modules, then grants — so a
 * renderer that shows only the first origin shows the most durable one.
 */
export const entitlementCapabilitySourceSchema = z
  .object({
    capability: entitlementKeySchema,
    origins: z.array(entitlementCapabilityOriginSchema).min(1),
  })
  .strict();

export type EntitlementCapabilitySource = z.infer<typeof entitlementCapabilitySourceSchema>;

/**
 * `capabilitySources` must cover `entitlements.capabilities` EXACTLY — one row each, no row for a
 * capability the customer does not hold, no duplicates.
 *
 * Set equality plus no duplicate rows, and deliberately NOT sortedness: the ordering is a rendering
 * convenience the resolver already provides, while a row that names a capability the customer does
 * not hold — or a capability with no row at all — is a provenance that lies about the set beside it.
 * Refusing on order would refuse a truthful snapshot.
 *
 * ABSENT IS NOT A DISAGREEMENT, AND THIS SAYS NOTHING ABOUT IT. That early return is the whole
 * reason this function is named and exported rather than written inline, and it is load-bearing
 * rather than defensive tidiness. `capabilitySources` is REQUIRED here and OPTIONAL on
 * `mtp/console-plan-features`, which also strips all three D15 fields at the RPC door for one
 * rollout so an already-running IAM pod does not reject them as unknown keys.
 *
 * MEASURED against the composed shape — their `.optional()` field with this body on top, parsing a
 * stripped snapshot — `safeParse` did NOT refuse: it threw
 * `TypeError: snapshot.capabilitySources is not iterable`. `readSnapshot` in
 * `services/iam/src/domain/tenant-role-bootstrap.service.ts` expects a result object and does not
 * catch a throw, so an old pod mid-rollout would CRASH the read instead of failing cleanly as
 * `entitlement_snapshot_malformed`. That is strictly worse than the defect the optional field
 * exists to close, because the clean failure at least retries under a named reason.
 *
 * AND DEFAULTING TO `[]` IS NO BETTER, which is why the guard returns rather than substitutes: an
 * empty array makes this report "no row for <every capability>", every stripped snapshot fails, and
 * the rolling-deploy break is back in full.
 *
 * WHY EXPORTED. The absent branch is UNREACHABLE through the schema on this branch — the field is
 * required, so zod's object parse refuses a missing key before any refinement runs — and a test that
 * rebuilt the optional schema to reach it would be a second implementation agreeing with itself.
 * Driving the shipped function is what makes the absent case testable against the code that ships.
 * The parameter type is deliberately WIDER than the current schema output (optional, readonly):
 * `.superRefine` is contravariant in its argument, so this still binds to the required-field schema
 * today and to the optional-field one after the merge, and TypeScript refuses the call site if the
 * shape ever drifts incompatibly.
 */
export function refineCapabilitySourceCoverage(
  snapshot: {
    entitlements: { capabilities: readonly string[] };
    capabilitySources?: readonly EntitlementCapabilitySource[];
  },
  ctx: z.RefinementCtx,
): void {
  const sources = snapshot.capabilitySources;
  if (!sources) return;
  const resolvedCapabilities = new Set<string>(snapshot.entitlements.capabilities);
  const explained = new Set<string>();
  const duplicated: string[] = [];
  const unresolved: string[] = [];
  for (const source of sources) {
    if (explained.has(source.capability)) duplicated.push(source.capability);
    explained.add(source.capability);
    if (!resolvedCapabilities.has(source.capability)) unresolved.push(source.capability);
  }
  const unexplained = [...resolvedCapabilities].filter((capability) => !explained.has(capability));
  if (!unexplained.length && !unresolved.length && !duplicated.length) return;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['capabilitySources'],
    message:
      'capabilitySources must cover entitlements.capabilities exactly, one row each' +
      (unexplained.length ? `; no row for ${unexplained.join(', ')}` : '') +
      (unresolved.length ? `; row for unresolved ${unresolved.join(', ')}` : '') +
      (duplicated.length ? `; duplicate row for ${duplicated.join(', ')}` : ''),
  });
}

/**
 * THE ROLLING-DEPLOY WINDOW THIS SNAPSHOT OPENS, recorded because it is REAL and unavoidable rather
 * than because it is theoretical.
 *
 * The snapshot object is `.strict()` and this change adds three REQUIRED fields to it (`moduleSet`,
 * `moduleRevision`, `capabilitySources`). IAM parses tenancy's reply with this very schema
 * (`tenant-role-bootstrap.service.ts`, `entitlementResolutionSchema.safeParse`), so during the Helm
 * upgrade that ships this, a mismatched pair fails in BOTH directions: an old IAM pod reading a new
 * tenancy pod rejects the three unknown keys, and a new IAM pod reading an old tenancy pod finds
 * them missing. Either way the reason is `entitlement_snapshot_malformed`.
 *
 * WHAT THAT COSTS, measured rather than guessed: `IamIdentityProvisioner.converge` maps a
 * non-configuration rejection to `identityConvergeFailed` with `retryable: true`, so a create saga
 * running THROUGH the rollout spends attempts against a budget of eight, and an unlucky one lands
 * on `tenancy_attempts_exhausted` — the exact state three tenants died in on 2026-08-18. It is not
 * silent and it is not permanent: the operator's `tenancy.tenant.retry` command re-arms it once the
 * pods have converged.
 *
 * BOTH DIRECTIONS ARE CLOSED, AND IT TAKES THREE CHANGES BECAUSE THE OLD POD CANNOT BE EDITED.
 * An earlier revision of this comment argued the window was unavoidable — "nothing in this commit
 * can make an already-deployed pod tolerate an unknown key". That half is still true. What it
 * missed is that nothing OBLIGES this release to send the key. The three fields are read by no wire
 * consumer at all: IAM parses this schema and never touches `moduleSet`, `moduleRevision` or
 * `capabilitySources`, and the console reads them IN-PROCESS off `resolveForTenantRow`, never off a
 * parsed reply. So:
 *
 *  1. THE THREE FIELDS ARE OPTIONAL. Closes new-IAM-reading-old-tenancy: the fields are simply
 *     absent and the snapshot parses. This costs nothing a required field was buying, because the
 *     "silently resolve a customer down to base tools with a green status" hole the comment above
 *     refuses is a hole in the RESOLVER, not in this schema — the console's own module set comes
 *     from the tenant aggregate, and an absent `capabilitySources` renders an empty provenance
 *     list, never a granted capability.
 *  2. THE SNAPSHOT OBJECT IS NO LONGER `.strict()`. Unknown keys are dropped rather than rejected,
 *     which is what a schema shared by two independently-deployed services has to do. `.strict()`
 *     between two pods that upgrade at different minutes is not a tighter contract, it is a
 *     scheduled outage: every future additive field would repeat this finding. The OUTER object
 *     keeps `.strict()` — its two keys are the discriminator and the payload, and neither side ever
 *     adds to them.
 *
 *     WHAT THAT COSTS, named rather than left to be discovered. `.strict()` was also catching a
 *     RENAME. Without it a sender that renames a field no longer fails the parse — the old name is
 *     dropped as unknown and the new one arrives absent, so the reader sees "the pod is older than
 *     this field" rather than "the two sides disagree". Downstream that degrades rather than
 *     breaks: `capabilityProvenance` in `apps/web/lib/platform/plan-features.ts` reads
 *     `?? []` and renders an empty provenance panel. This is the right trade — an ADDITIVE field is
 *     routine and a rename is not, so paying a scheduled outage on every addition to catch a rename
 *     nobody performs is the wrong side of the bargain — but the cost is real and it is a silent
 *     one. A rename of any field on this object must be treated as a wire break and staged like
 *     one, because this schema will no longer say so.
 *  3. THIS RELEASE DOES NOT PUT THE THREE KEYS ON THE WIRE AT ALL — see
 *     `stripUndeployedCompositionFields` below. Closes old-IAM-reading-new-tenancy, which is the
 *     direction (2) cannot help with, because the pod already running holds the strict schema.
 *
 * WHAT THE NEXT RELEASE DOES: delete `stripUndeployedCompositionFields` and its one call site. By
 * then every pod holds (2) and tolerates the keys. The fields stay optional — nothing on the wire
 * reads them, so requiring them would buy a rollout hazard back for nothing.
 *
 * ------------------------------------------------------------------------------------------------
 * MERGING WITH `mtp/d15-modules-schema` — AND THIS BRANCH MUST NOT REACH TRUNK OR A CLUSTER WITHOUT
 * IT. THAT IS A HARD ORDERING CONSTRAINT, NOT A PREFERENCE, AND IT HAS TWO SEPARATE HALVES.
 *
 * HALF ONE — the schema, AND IT IS ALREADY CLOSED ON THAT BRANCH. An earlier revision of this
 * paragraph instructed whoever merges to add a guard by hand. That instruction is now STALE and is
 * recorded as having been stale rather than silently deleted, because a comment telling a merger to
 * perform a fix somebody has already performed is how a merger performs it twice. That branch's
 * `.superRefine` enforces that `capabilitySources` covers `entitlements.capabilities` exactly; it
 * was written against the REQUIRED field, and against this branch's optional field
 * `for (const source of undefined)` is a TypeError thrown OUT of `safeParse`, which IAM's
 * `readSnapshot` does not catch — an old tenancy pod crashes the read instead of returning the
 * clean `entitlement_snapshot_malformed` this comment is about. Defaulting to `[]` is no better:
 * the refinement then reports "no row for <every capability>" and every stripped snapshot fails.
 * `20e4d2d0` on that branch closed it exactly as specified, by extracting and exporting
 * `refineCapabilitySourceCoverage` with an early return when the field is absent — "could not
 * check" must not become "no", the rule this repository already states for the entitlement and
 * operator-discovery lookups. Nothing is owed here at merge time beyond keeping both sides: the
 * fields stay `.optional()`, this object stays WITHOUT `.strict()` (that branch still carries
 * `.strict()` here), and its `.superRefine` is additive and is kept.
 *
 * HALF TWO — the one that actually breaks a customer, AND IT IS ENFORCED BY A GATE RATHER THAN BY
 * THIS PARAGRAPH. This branch empties the seeded plans' tier capability lists and moves every
 * product feature onto the tenant row's `moduleSet`; all three writers of that field miss a row
 * that is neither ACTIVE nor SUSPENDED when the pod boots, so an operator Retry on a parked tenant
 * brings the customer up ACTIVE with modules missing and the console reading `converged`. That
 * branch's `moduleSetNotComposedYet` park is the fix. The constraint is asserted in
 * `tools/deploy/tenancy-plan-catalogue.test.mjs` ("an emptied tier catalogue is not deployable
 * without the guard on an uncomposed row"), which is in `deploy:config:test` — so it is RED on this
 * branch alone and GREEN on the merge, and no reader has to notice this paragraph for it to hold.
 * ------------------------------------------------------------------------------------------------
 */
export const resolvedEntitlementSnapshotSchema = z
  .object({
    status: z.literal('resolved'),
    snapshot: z
      .object({
        version: z.literal(1),
        tenantId: z.string().min(1),
        planId: planIdSchema,
        /**
         * The entitlement revision this snapshot answers for — distinct from `version`, which is
         * the SCHEMA version and is the same 1 for every snapshot ever produced.
         *
         * Without it a caller that asks for revision 8 and is handed revision 7 cannot tell, and
         * applies a stale grant while reporting success. `tenantId` and `planId` were already
         * echoed for exactly that reason; the revision was the third half of the pointer and was
         * the only one nobody could check.
         */
        entitlementRevision: z.number().int().nonnegative(),
        evaluatedAt: z.string().datetime(),
        entitlements: entitlementSetSchema,
        /**
         * The composition this snapshot resolved (D15), echoed with its revision for the same
         * reason `entitlementRevision` is echoed: a console that asked for revision 4 and is handed
         * revision 3 renders a module checkbox the customer does not have.
         *
         * Sorted, and DISTINCT FROM `entitlements.capabilities`: the capabilities are what the
         * customer can reach, the module set is what they bought. A module can be in the set and
         * absent from the capabilities — a compliance hold removes it — and that difference is
         * precisely what an operator needs to see.
         */
        moduleSet: z.array(entitlementKeySchema).optional(),
        moduleRevision: z.number().int().nonnegative().optional(),
        /**
         * One row per resolved capability, sorted by capability, covering `entitlements.capabilities`
         * exactly — a capability a hold removed has no row, because it is not in the set.
         *
         * THE COVERAGE IS ENFORCED BELOW, and until this it was not. MEASURED against `dist`: a
         * snapshot carrying three capabilities and ONE source row parsed ACCEPTED, and a source row
         * naming a capability absent from the resolved set parsed ACCEPTED. Two comments asserted
         * the property — this one and the iam fixture's header — and nothing checked it.
         *
         * It does no live harm today because IAM derives roles from `entitlements.capabilities`, not
         * from these rows. It is enforced anyway for two reasons: the iam fixture's whole derivation
         * is justified by this requirement, and this is the field D15 calls "recorded, reviewable"
         * and the console renders — a provenance that is allowed to disagree with the set it
         * explains is worse than no provenance.
         */
        capabilitySources: z.array(entitlementCapabilitySourceSchema).optional(),
        subscriptionId: z.string().min(1).nullable(),
        appliedGrantIds: z.array(z.string().min(1)),
        appliedHoldIds: z.array(z.string().min(1)),
      })
      .superRefine(refineCapabilitySourceCoverage),
    // ^ DELIBERATELY NOT `.strict()`. See point (2) of the header above: this object crosses a wire
    // between two services that upgrade minutes apart, so an unknown key must be dropped rather
    // than rejected. The outer object below keeps `.strict()`.
  })
  .strict();

export type ResolvedEntitlementSnapshot = z.infer<typeof resolvedEntitlementSnapshotSchema>;

/**
 * THE THREE COMPOSITION FIELDS, REMOVED FROM A REPLY THAT IS ABOUT TO CROSS THE WIRE.
 *
 * DELETE THIS FUNCTION AND ITS ONE CALL SITE IN THE RELEASE AFTER THE ONE THAT SHIPS IT.
 * It exists for exactly one rollout: the IAM pods already running hold a `.strict()` snapshot schema
 * compiled from the previous source, and would reject these three keys as unknown —
 * `entitlement_snapshot_malformed`, retryable, which spends a create saga's eight attempts and can
 * park a brand-new customer at `PROVISIONING_FAILED`. Nothing can be edited in a pod that is already
 * running, so the only side that can prevent it is the sender.
 *
 * The one call site is `EntitlementResolutionService.resolve` — the RPC door. The operator console
 * does NOT go through it: `readPlanFeatures` calls `resolveForTenantRow` in-process and reads the
 * complete snapshot, so this costs the Plan & Features screen nothing.
 */
export function stripUndeployedCompositionFields(
  resolution: EntitlementResolution,
): EntitlementResolution {
  if (resolution.status !== 'resolved') return resolution;
  const { moduleSet, moduleRevision, capabilitySources, ...wireSafe } = resolution.snapshot;
  void moduleSet;
  void moduleRevision;
  void capabilitySources;
  return { status: 'resolved', snapshot: wireSafe };
}

export const unresolvedEntitlementSnapshotSchema = z
  .object({
    status: z.literal('unresolved'),
    tenantId: z.string().min(1),
    failures: z
      .array(
        z
          .object({
            source: z.enum([
              'resolver_input',
              'plan_catalogue',
              'subscription',
              'operator_grants',
              'compliance_holds',
            ]),
            reason: z.string().min(1),
            retryable: z.boolean(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type UnresolvedEntitlementSnapshot = z.infer<typeof unresolvedEntitlementSnapshotSchema> & {
  /** Failed reads cannot carry an empty or stale entitlement payload. */
  snapshot?: never;
  entitlements?: never;
};

export const entitlementResolutionSchema = z.discriminatedUnion('status', [
  resolvedEntitlementSnapshotSchema,
  unresolvedEntitlementSnapshotSchema,
]);

export type EntitlementResolution = ResolvedEntitlementSnapshot | UnresolvedEntitlementSnapshot;

/**
 * Parsed once, at module load, rather than cast. The parse is the proof that every id in
 * `BASE_TOOL_CAPABILITIES` is a legal entitlement key — a typo there throws on import instead of
 * producing a snapshot carrying a capability nothing can match.
 */
const BASE_TOOL_ENTITLEMENT_KEYS: readonly EntitlementKey[] = BASE_TOOL_CAPABILITIES.map((id) =>
  entitlementKeySchema.parse(id),
);

type WorkingEntitlements = {
  /**
   * A Map rather than a Set: the value is every reason the capability is in the set, in the order
   * the reasons were applied. Membership is `has`, exactly as before; the provenance rides along
   * instead of being reconstructed afterwards by a second pass that could disagree with this one.
   */
  capabilities: Map<EntitlementKey, EntitlementCapabilityOrigin[]>;
  cameraHours: CameraHoursAllowance;
};

function workingCopy(cameraHours: CameraHoursAllowance): WorkingEntitlements {
  return {
    capabilities: new Map(),
    cameraHours: { ...cameraHours, window: { ...cameraHours.window } },
  };
}

function addCapability(
  target: WorkingEntitlements,
  capability: EntitlementKey,
  origin: EntitlementCapabilityOrigin,
): void {
  const origins = target.capabilities.get(capability);
  if (!origins) {
    target.capabilities.set(capability, [origin]);
    return;
  }
  // ponytail: identity by JSON — every origin is one to three primitive fields written by a literal
  // in this file, so key order is fixed by construction and a structural compare buys nothing.
  const serialized = JSON.stringify(origin);
  if (!origins.some((existing) => JSON.stringify(existing) === serialized)) origins.push(origin);
}

function applyGrant(target: WorkingEntitlements, grant: OperatorEntitlementGrant): void {
  const origin: EntitlementCapabilityOrigin = {
    kind: 'grant',
    grantId: grant.grantId,
    expiresAt: grant.validity.kind === 'bounded' ? grant.validity.expiresAt : null,
  };
  grant.addCapabilities.forEach((capability) => addCapability(target, capability, origin));
  if (grant.addCameraHours.kind === 'unlimited') {
    target.cameraHours = { kind: 'unlimited', window: target.cameraHours.window };
  } else if (grant.addCameraHours.kind === 'add' && target.cameraHours.kind === 'capped') {
    target.cameraHours = {
      ...target.cameraHours,
      hours: target.cameraHours.hours + grant.addCameraHours.hours,
    };
  }
}

/**
 * OPEN OWNER QUESTION, RECORDED HERE RATHER THAN DECIDED: a compliance hold can remove a BASE TOOL.
 *
 * Measured on this branch: a hold naming `site-topology` takes a non-lapsed paying customer from 12
 * resolved capabilities to 11, and the one it removes is the drawing surface. D15b says "a fence
 * that withholds them is a defect, not a tier" — but that sentence is written about MODULE
 * COMPOSITION (its own heading is the fence consequence of D15a), and a legal or regulatory hold is
 * arguably a different kind of thing from a tier: a hold is a lawyer saying stop, not a price.
 *
 * Both readings are defensible and only the owner can pick, so nothing here does. What the code
 * does today is remove it, which is the status quo — a hold removes whatever it names.
 *  - If holds must never reach base tools, the fix is one filter in this function and it should
 *    carry the owner's words the way `BASE_TOOL_CAPABILITIES` carries them.
 *  - If they may, this comment is the record that somebody looked and it was deliberate.
 * There is no hold store anywhere in this repository yet (`EntitlementResolutionService` reports
 * `complianceHolds` as resolved-and-empty), so nothing is live either way.
 */
function applyHold(target: WorkingEntitlements, hold: ComplianceEntitlementHold): boolean {
  let changed = false;
  hold.removeCapabilities.forEach((capability) => {
    // The whole row goes, provenance and all: a capability that is not in the resolved set has no
    // origin to render, and a leftover row would tell the console the customer still holds it.
    changed = target.capabilities.delete(capability) || changed;
  });
  if (hold.cameraHoursRestriction.kind === 'suspend') {
    if (target.cameraHours.kind !== 'capped' || target.cameraHours.hours !== 0) {
      target.cameraHours = { kind: 'capped', hours: 0, window: target.cameraHours.window };
      changed = true;
    }
  } else if (hold.cameraHoursRestriction.kind === 'cap') {
    const current = target.cameraHours.kind === 'capped' ? target.cameraHours.hours : Infinity;
    const capped = Math.min(current, hold.cameraHoursRestriction.hours);
    if (capped < current) {
      target.cameraHours = {
        kind: 'capped',
        hours: capped,
        window: hold.cameraHoursRestriction.window,
      };
      changed = true;
    }
  }
  return changed;
}

function sourceForInputIssue(path: PropertyKey[]): EntitlementReadSource {
  switch (path[0]) {
    case 'plan':
      return 'plan_catalogue';
    case 'subscription':
      return 'subscription';
    case 'operatorGrants':
      return 'operator_grants';
    case 'complianceHolds':
      return 'compliance_holds';
    default:
      return 'resolver_input';
  }
}

function tenantIdFromUnknown(input: unknown): string {
  if (typeof input !== 'object' || input === null || !('tenantId' in input)) {
    return 'invalid-resolver-input';
  }
  const tenantId = (input as { tenantId?: unknown }).tenantId;
  return typeof tenantId === 'string' && tenantId.trim().length > 0
    ? tenantId.trim()
    : 'invalid-resolver-input';
}

function invalidInputResolution(input: unknown, error: z.ZodError): UnresolvedEntitlementSnapshot {
  const reasons = new Map<EntitlementReadSource, string[]>();
  for (const issue of error.issues) {
    const source = sourceForInputIssue(issue.path);
    const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
    const sourceReasons = reasons.get(source) ?? [];
    sourceReasons.push(`${path}: ${issue.message}`);
    reasons.set(source, sourceReasons);
  }
  return {
    status: 'unresolved',
    tenantId: tenantIdFromUnknown(input),
    failures: [...reasons].map(([source, sourceReasons]) => ({
      source,
      reason: `invalid entitlement resolver input: ${sourceReasons.join('; ')}`,
      retryable: false,
    })),
  };
}

function sameWindow(left: CameraHoursAllowance['window'], right: CameraHoursAllowance['window']) {
  return left.unit === right.unit && left.count === right.count;
}

/**
 * FOR THE BILLING LANE, BEFORE IT WRITES ITS FIRST SUBSCRIPTION. This fence compares the
 * subscription's effective capabilities against the PLAN's, and under D15 the plan carries TIER
 * ATTRIBUTES ONLY — `starter.entitlements.capabilities` is now literally `[]` in the seeded
 * catalogue.
 *
 * So a subscription whose effective set was built by copying a customer's RESOLVED capabilities —
 * the obvious-looking thing to do, since that is what the customer can reach — makes the whole
 * snapshot UNRESOLVED, on `subscription capability is absent from plan: analytics`. Not degraded,
 * not partial: the customer resolves to nothing and their role bootstrap stops.
 *
 * That is CORRECT under D15 rather than a bug to route around: a subscription is a commercial
 * agreement about the TIER, and modules are composed on the tenant aggregate beside it. The
 * effective set belongs to the same vocabulary as the plan's — capacity and service level — and
 * modules must not be copied into it.
 *
 * Harmless today (no subscription store exists anywhere in this repository) and recorded here
 * because this is the function whose message the billing lane will be reading when it happens.
 */
function subscriptionExcessReason(
  plan: PlanCatalogueEntry,
  subscription: EffectiveEntitlementSubscription,
): string | null {
  const planCapabilities = new Set(plan.entitlements.capabilities);
  const excessiveCapability = subscription.effectiveEntitlements.capabilities.find(
    (capability) => !planCapabilities.has(capability),
  );
  if (excessiveCapability) {
    return `subscription capability is absent from plan: ${excessiveCapability}`;
  }

  const planHours = plan.entitlements.cameraHours;
  const subscriptionHours = subscription.effectiveEntitlements.cameraHours;
  if (!sameWindow(planHours.window, subscriptionHours.window)) {
    return 'subscription camera-hours window does not match plan';
  }
  if (planHours.kind === 'capped') {
    if (subscriptionHours.kind === 'unlimited') {
      return 'subscription camera-hours are unlimited but plan is capped';
    }
    if (subscriptionHours.hours > planHours.hours) {
      return 'subscription camera-hours exceed plan cap';
    }
  }
  return null;
}

function subscriptionIsActive(
  subscription: EffectiveEntitlementSubscription,
  evaluatedAt: number,
): boolean {
  const effectiveFrom = Date.parse(subscription.effectiveFrom);
  const effectiveUntil =
    subscription.effectiveUntil === null ? null : Date.parse(subscription.effectiveUntil);
  return (
    Number.isFinite(effectiveFrom) &&
    (effectiveUntil === null || Number.isFinite(effectiveUntil)) &&
    effectiveFrom <= evaluatedAt &&
    (effectiveUntil === null || evaluatedAt < effectiveUntil)
  );
}

function readFailures(input: EntitlementResolverInput): UnresolvedEntitlementSnapshot['failures'] {
  const reads = [input.plan, input.subscription, input.operatorGrants, input.complianceHolds];
  return reads
    .filter(
      (read): read is Extract<(typeof reads)[number], { status: 'unresolved' }> =>
        read.status === 'unresolved',
    )
    .map(({ source, reason, retryable }) => ({ source, reason, retryable }));
}

function resolvedValue<T>(read: EntitlementRead<T>): T {
  if (read.status === 'resolved') return read.value;
  throw new Error(`unresolved entitlement read escaped failure collection: ${read.source}`);
}

/** Ordered resolver: plan/subscription policy -> additive grants -> subtractive holds. */
export function resolveEntitlementSnapshot(input: EntitlementResolverInput): EntitlementResolution;
export function resolveEntitlementSnapshot(input: unknown): EntitlementResolution;
export function resolveEntitlementSnapshot(unparsedInput: unknown): EntitlementResolution {
  const parsedInput = entitlementResolverInputSchema.safeParse(unparsedInput);
  if (!parsedInput.success) return invalidInputResolution(unparsedInput, parsedInput.error);
  const input = parsedInput.data;

  const failures = readFailures(input);
  if (failures.length > 0) {
    return { status: 'unresolved', tenantId: input.tenantId, failures };
  }

  const plan = resolvedValue(input.plan);
  const subscription = resolvedValue(input.subscription);
  const grants = resolvedValue(input.operatorGrants);
  const holds = resolvedValue(input.complianceHolds);
  const evaluatedAt = Date.parse(input.evaluatedAt);
  if (!Number.isFinite(evaluatedAt)) {
    return {
      status: 'unresolved',
      tenantId: input.tenantId,
      failures: [
        {
          source: 'resolver_input',
          reason: 'evaluatedAt is not a parseable timestamp',
          retryable: false,
        },
      ],
    };
  }
  if (
    subscription &&
    (subscription.tenantId !== input.tenantId || subscription.planId !== plan.planId)
  ) {
    return {
      status: 'unresolved',
      tenantId: input.tenantId,
      failures: [
        {
          source: 'subscription',
          reason: 'effective subscription does not match resolver tenant and plan',
          retryable: false,
        },
      ],
    };
  }
  const mismatchedGrant = grants.find((grant) => grant.tenantId !== input.tenantId);
  if (mismatchedGrant) {
    return {
      status: 'unresolved',
      tenantId: input.tenantId,
      failures: [
        {
          source: 'operator_grants',
          reason: `operator grant does not match resolver tenant: ${mismatchedGrant.grantId}`,
          retryable: false,
        },
      ],
    };
  }
  const mismatchedHold = holds.find((hold) => hold.tenantId !== input.tenantId);
  if (mismatchedHold) {
    return {
      status: 'unresolved',
      tenantId: input.tenantId,
      failures: [
        {
          source: 'compliance_holds',
          reason: `compliance hold does not match resolver tenant: ${mismatchedHold.holdId}`,
          retryable: false,
        },
      ],
    };
  }
  const unauthorizedGrant = grants.find(
    (grant) =>
      !(
        grant.validity.kind === 'perpetual'
          ? input.perpetualGrantIssuerIds
          : input.boundedGrantIssuerIds
      ).includes(grant.issuedBy),
  );
  if (unauthorizedGrant) {
    return {
      status: 'unresolved',
      tenantId: input.tenantId,
      failures: [
        {
          source: 'operator_grants',
          reason: `grant issuer is not authorized for ${unauthorizedGrant.validity.kind} grants: ${unauthorizedGrant.grantId}`,
          retryable: false,
        },
      ],
    };
  }

  if (subscription) {
    const excessReason = subscriptionExcessReason(plan, subscription);
    if (excessReason) {
      return {
        status: 'unresolved',
        tenantId: input.tenantId,
        failures: [
          {
            source: 'subscription',
            reason: excessReason,
            retryable: false,
          },
        ],
      };
    }
  }
  const activeSubscription =
    subscription && subscriptionIsActive(subscription, evaluatedAt) ? subscription : null;

  /**
   * THE D15 COMPOSITION: base tools ∪ tier attributes ∪ module set, then grants, then holds.
   *
   * WHAT THIS REPLACED, so nobody re-derives the old shape: the plan's `entitlements.capabilities`
   * used to BE the customer's feature list, which welded every feature to a tier ("LPR = business
   * only"). Owner decision D15, 2026-08-19, ruled that wrong for this product: a tier now carries
   * capacity and service level only — "a tier never gates a product feature" — and the features are
   * composed per customer as modules. So the plan list is read as TIER ATTRIBUTES here and the
   * per-tier screen map is an input to nothing.
   *
   * A LAPSED CUSTOMER GETS THE DEGRADED SET AND NOTHING ELSE — not the base tools, not their
   * modules. BILL-001: "stopped = product off, billing screen on". Unioning the base tools in here
   * would hand a customer who has stopped paying Live, Alerts, Recordings and the drawing tools,
   * which is the opposite of what D15b is for: drawing is free of TIERS AND MODULES, not free of
   * paying. Their composition is untouched on the aggregate and comes straight back on payment.
   *
   * An ACTIVE subscription's effective set stands in for the plan's tier attributes, exactly as it
   * did before, and is still fenced by `subscriptionExcessReason` against the plan.
   */
  const lapsed = subscription !== null && activeSubscription === null;
  const baseEntitlements = lapsed
    ? plan.renewalFailurePolicy.degradedEntitlements
    : (activeSubscription?.effectiveEntitlements ?? plan.entitlements);
  const target = workingCopy(baseEntitlements.cameraHours);
  if (lapsed) {
    baseEntitlements.capabilities.forEach((capability) =>
      addCapability(target, capability, { kind: 'degraded' }),
    );
  } else {
    // D15b, first and unconditionally. Nothing below adds them, so nothing below can be the reason
    // they are missing; only a compliance hold can take one away.
    BASE_TOOL_ENTITLEMENT_KEYS.forEach((capability) =>
      addCapability(target, capability, { kind: 'base_tool' }),
    );
    const tierOrigin: EntitlementCapabilityOrigin = activeSubscription
      ? { kind: 'subscription', subscriptionId: activeSubscription.subscriptionId }
      : { kind: 'tier_attribute', planId: plan.planId };
    baseEntitlements.capabilities.forEach((capability) =>
      addCapability(target, capability, tierOrigin),
    );
    input.moduleSet.forEach((capability) => addCapability(target, capability, { kind: 'module' }));
  }
  const mismatchedHoldWindow = holds.find(
    (hold) =>
      hold.cameraHoursRestriction.kind === 'cap' &&
      !sameWindow(hold.cameraHoursRestriction.window, target.cameraHours.window),
  );
  if (mismatchedHoldWindow) {
    return {
      status: 'unresolved',
      tenantId: input.tenantId,
      failures: [
        {
          source: 'compliance_holds',
          reason: `camera-hours hold window does not match entitlement window: ${mismatchedHoldWindow.holdId}`,
          retryable: false,
        },
      ],
    };
  }

  const appliedGrantIds: string[] = [];
  for (const grant of grants) {
    if (grant.validity.kind === 'bounded') {
      const expiresAt = Date.parse(grant.validity.expiresAt);
      if (!Number.isFinite(expiresAt)) {
        return {
          status: 'unresolved',
          tenantId: input.tenantId,
          failures: [
            {
              source: 'operator_grants',
              reason: `grant expiresAt is not a parseable timestamp: ${grant.grantId}`,
              retryable: false,
            },
          ],
        };
      }
      if (expiresAt <= evaluatedAt) continue;
    }
    applyGrant(target, grant);
    appliedGrantIds.push(grant.grantId);
  }

  const appliedHoldIds: string[] = [];
  for (const hold of holds) {
    if (applyHold(target, hold)) appliedHoldIds.push(hold.holdId);
  }

  const capabilities = [...target.capabilities.keys()].sort();
  return {
    status: 'resolved',
    snapshot: {
      version: 1,
      tenantId: input.tenantId,
      planId: plan.planId,
      entitlementRevision: input.entitlementRevision,
      evaluatedAt: input.evaluatedAt,
      entitlements: {
        capabilities,
        cameraHours: target.cameraHours,
      },
      // The composition as the aggregate stated it, sorted and de-duplicated. Echoed even when the
      // customer is lapsed and none of it resolved: what they bought is still what they bought, and
      // a console that showed an empty module list for a lapsed customer would read as a downgrade.
      moduleSet: [...new Set(input.moduleSet)].sort(),
      moduleRevision: input.moduleRevision,
      capabilitySources: capabilities.map((capability) => ({
        capability,
        origins: target.capabilities.get(capability) as EntitlementCapabilityOrigin[],
      })),
      subscriptionId: activeSubscription?.subscriptionId ?? null,
      appliedGrantIds,
      appliedHoldIds,
    },
  };
}

/**
 * One (camera, AI service) pair. Pack 13 §5 is explicit that the counted thing is
 * `maxCameraAiAssignments`, not `maxCameras`: one camera running three services is three billable
 * assignments.
 */
export const cameraAiAssignmentSchema = z
  .object({
    cameraId: z.string().trim().min(1),
    service: billableAiServiceSchema,
  })
  .strict();

export type CameraAiAssignment = z.infer<typeof cameraAiAssignmentSchema>;

/**
 * The subscription's own billing terms: the half of every comparison below that does NOT come from
 * the plan.
 *
 * WHY THIS IS A RECORD AND NOT THREE LOOSE FIELDS SITTING BESIDE THE USAGE. A cadence check is
 * worth something only if the two sides have different provenance. When the cadence was a bare
 * field on a bag of usage, the caller assembling that bag already had the plan open and the
 * natural thing to write was `billingCadence: plan.commercialTerms.billingCadence` — after which
 * the comparison holds for every input, reads green, and bills one month of the ten that were
 * sold. Naming the sale, the plan it was sold against and the card it pinned makes that assembly
 * conspicuous instead of automatic: four fields have to be stated, and the plan already open in
 * the caller's hand cannot state three of them.
 *
 * WHAT IT DOES NOT DO — corrected 2026-08-13, because the sentence that stood here was false. It
 * said that a caller holding a subscription row passes it straight through. There is no such row
 * to pass. This repository has no subscription aggregate at all (see `l0-2.md`), and the one
 * subscription SHAPE that does exist — `effectiveEntitlementSubscriptionSchema` above, which is
 * the resolver's entitlement view — carries `subscriptionId`, `planId` and `billingCadence` but
 * no `pinnedRateCardVersion`. Adding that field would not make a spread work either: this schema
 * is `.strict()`, so the row's five other keys are refused. Every caller today assembles these
 * terms by hand, field by field. Both halves of that are pinned by the last test in
 * `billing-entitlements-invoice-math.contract.test.mjs`, so the claim cannot quietly go stale
 * again.
 *
 * DECLARED LIMIT, because the alternative is a false claim in source: a pure function cannot prove
 * provenance. A caller that fabricates all four fields still gets a number back, and a fabricated
 * record is indistinguishable from a real one here. What this shape removes is the ACCIDENTAL
 * caller — the one that reaches for `plan.commercialTerms` because the plan is the object already
 * open — and the accidental version is the one that ships. Closing the other half needs the
 * canonical subscription aggregate, which is a hard prerequisite on the first product caller of
 * `computeSubscriptionCharge` rather than on the function itself: `l0-1.md`, ask 6.
 */
export const subscriptionBillingTermsSchema = z
  .object({
    /**
     * Which sale this is. Deliberately unused by the arithmetic: it is here so that a caller has to
     * name a sale before it is handed a number. It does not prove a sale happened — nothing in this
     * repository persists one — so it raises the cost of the accidental caller, not of a determined
     * one.
     */
    subscriptionId: z.string().trim().min(1),
    /**
     * The plan the subscription was sold against, checked against the plan passed in. A charge
     * computed from one customer's subscription and another plan's rate card is a wrong invoice
     * with no field on it that looks wrong.
     */
    planId: planIdSchema,
    /**
     * The cadence the SUBSCRIPTION was sold on, checked against the plan's exactly as the rate-card
     * version below is — same shape, same reason, larger blast radius.
     *
     * A rate-card mismatch bills the wrong rate. A CADENCE mismatch bills one month where ten were
     * agreed: the customer pays ₹590 for a year they agreed ₹5,900 for, and every field of the
     * breakdown is internally consistent, so nothing on the invoice looks wrong. The cadence lives
     * on the plan and the subscription independently
     * (`effectiveEntitlementSubscriptionSchema.billingCadence`), so they can differ — a repriced or
     * re-termed plan moving under a live subscription is exactly how.
     *
     * `none` is not admitted here: it is a plan state, never a subscription that was sold.
     */
    billingCadence: z.enum(['monthly', 'yearly']),
    /**
     * The rate-card version the subscription pinned. Required, not defaulted: a caller that cannot
     * state which card it is billing against must not be handed a number it will put on an invoice.
     */
    pinnedRateCardVersion: z.number().int().positive(),
  })
  .strict();

export type SubscriptionBillingTerms = z.infer<typeof subscriptionBillingTermsSchema>;

export const subscriptionChargeUsageSchema = z
  .object({
    subscription: subscriptionBillingTermsSchema,
    assignments: z.array(cameraAiAssignmentSchema),
  })
  .strict();

export type SubscriptionChargeUsage = z.infer<typeof subscriptionChargeUsageSchema>;

export type SubscriptionChargeRefusalCode =
  | 'invalid_plan_input'
  | 'invalid_usage_input'
  | 'subscription_plan_mismatch'
  | 'billing_cadence_not_billable'
  | 'billing_cadence_mismatch'
  | 'plan_has_no_rate_card'
  | 'rate_card_version_mismatch'
  | 'service_not_in_rate_card'
  | 'gst_treatment_not_supported'
  | 'amount_exceeds_safe_range';

export type SubscriptionChargeRefusal = {
  code: SubscriptionChargeRefusalCode;
  reason: string;
};

export type SubscriptionChargeLineItem = {
  service: BillableAiService;
  /** Distinct (camera, service) pairs counted for this service. */
  assignments: number;
  unitPriceMinor: number;
  amountMinor: number;
};

export type SubscriptionChargeBreakdown = {
  planId: PlanId;
  rateCardVersion: number;
  currency: PaymentCurrency;
  /** Echoed so an invoice can state WHY the floor applied, not merely that it did. */
  minBillableCameras: number;
  /**
   * PER MONTH, on every cadence. An invoice has to show the rate the customer agreed to — per
   * camera, per service, per month — and a yearly customer agreed to the same rate card as a
   * monthly one. In published rate-card order; a service with no assignments is omitted.
   */
  lineItems: SubscriptionChargeLineItem[];
  /** Per month. */
  usageSubtotalMinor: number;
  /** Per month — `commercialTerms.amountMinor`, which is a monthly floor on every cadence. */
  floorMinor: number;
  chargedBasis: 'usage' | 'floor';
  /** Per month, after the floor. The basis the term below is derived from. */
  monthlySubtotalMinor: number;
  billingCadence: 'monthly' | 'yearly';
  /** Months actually paid for in this one payment: 1 monthly, 10 yearly. */
  monthsBilled: number;
  /** Months the payment covers: 1 monthly, 12 yearly. The two free months, made visible. */
  monthsCovered: number;
  /** `monthlySubtotalMinor x monthsBilled` — the taxable value of this one payment. */
  subtotalMinor: number;
  taxRateBasisPoints: number;
  taxMinor: number;
  /** The amount actually taken. Charge this; never multiply or divide it again. */
  totalMinor: number;
};

/**
 * Discriminated union rather than a throw, matching `EntitlementResolution` above: this file's one
 * existing entry point never throws, it answers `resolved` or `unresolved`. A caller cannot ignore
 * a refusal because `charge` exists only on the `computed` arm, exactly as `snapshot` exists only
 * on the `resolved` arm.
 */
export type SubscriptionChargeResult =
  | { status: 'computed'; charge: SubscriptionChargeBreakdown }
  | { status: 'refused'; failures: SubscriptionChargeRefusal[] };

/**
 * GST is EXCLUSIVE: the tax is added on top of the subtotal, never carved out of it.
 *
 * ROUNDING RULE, stated because "whatever JavaScript does" is not a rule. The tax is
 * `subtotal x rate / 10000` rounded HALF-UP — a tie goes to the larger minor unit — and every step
 * is integer arithmetic, so no float ever touches the money path. `%` and the exact-multiple
 * division below are both exact on integers, which `Math.round(a / b)` is not obliged to be.
 * Worked: 25 paise at 18% is 4.5 paise and bills as 5.
 *
 * Returns `null` rather than a wrong number when `subtotal x rate` leaves the exact integer range —
 * see `firstUnsafeAmount` for the bound and why it is enough. This multiply is the widest
 * intermediate on the whole path, so it is the one that leaves that range first.
 */
function taxOnSubtotalMinor(subtotalMinor: number, rateBasisPoints: number): number | null {
  const scaled = subtotalMinor * rateBasisPoints;
  if (!Number.isSafeInteger(scaled)) return null;
  const remainder = scaled % 10000;
  const whole = (scaled - remainder) / 10000;
  return remainder * 2 >= 10000 ? whole + 1 : whole;
}

/**
 * The bound on every money value this function touches: `Number.MAX_SAFE_INTEGER`.
 *
 * INTEGER-VALUED IS NOT SAFE. `z.number().int()` admits doubles far above this bound, and integer
 * arithmetic stops being exact there: `MAX_SAFE_INTEGER * 3` evaluates to 27021597764222972 where
 * the exact product is 27021597764222973. `Number.isInteger` still answers true, so a test that
 * asks only that cannot see it. A wrong number on an invoice with nothing to show it went wrong is
 * the worst outcome on this path, so an input or intermediate outside the bound is REFUSED.
 *
 * The bound is enough for every real invoice by a wide margin: 9,007,199,254,740,991 paise is
 * ₹90,071,992,547,409.91 — about ₹90 lakh crore of one tenant's AI charges in ONE month, against a
 * rate card whose dearest row is ₹1,000 per camera per month. The largest bill this card can
 * honestly produce is many orders of magnitude below it.
 *
 * One comparison catches both failures at once: a product or sum of non-negative integers whose
 * exact value exceeds the bound always LANDS above it as a double too, so "too large" and "no
 * longer exact" are the same check.
 */
function firstUnsafeAmount(values: number[]): number | undefined {
  return values.find((value) => !Number.isSafeInteger(value));
}

function refusedCharge(
  code: SubscriptionChargeRefusalCode,
  reason: string,
): SubscriptionChargeResult {
  return { status: 'refused', failures: [{ code, reason }] };
}

/**
 * How many months one payment buys, and how many it covers. Owner, 2026-08-12: "Yearly = pay 10
 * months, get 12, charged once ... Two months free is a PRICE, never a separate code path — the
 * monthly computation runs, then x10 for the yearly term."
 *
 * So this table is the ONLY thing the cadence changes. There is no yearly summation, no yearly rate
 * card and no yearly floor: the same monthly arithmetic runs and its result is multiplied. A
 * `quarterly` or `weekly` cadence added to the schema and not to this table is a COMPILE error, not
 * a silent fall-through to one month — that is what the `satisfies` is doing.
 */
const TERM_MONTHS_BY_CADENCE = {
  monthly: { billed: 1, covered: 1 },
  yearly: { billed: 10, covered: 12 },
} as const satisfies Record<
  Exclude<PlanCatalogueEntry['commercialTerms']['billingCadence'], 'none'>,
  { billed: number; covered: number }
>;

type BillableCadence = keyof typeof TERM_MONTHS_BY_CADENCE;

/**
 * The charge for one billing term: the sum over distinct (camera, AI service) pairs of that
 * service's monthly rate, floored at the plan minimum, multiplied by the months the term bills, plus
 * exclusive GST on the term. Pure — it reads its two arguments and mutates neither.
 *
 * NAMED FOR THE TERM, NOT THE MONTH, and it used to be `computeMonthlyCharge`. `totalMinor` is the
 * one payment actually taken, which on a yearly plan is ten months; a function still called
 * "monthly" returning that number is a name that puts a 10x error on an invoice.
 */
export function computeSubscriptionCharge(
  plan: PlanCatalogueEntry,
  usage: SubscriptionChargeUsage,
): SubscriptionChargeResult {
  /**
   * The PLAN is parsed at the door exactly as the usage is, and for the same reason: a TypeScript
   * type cannot encode a positive price, a non-empty rate card or a service appearing at most once,
   * so a plan that reached this call deserialized from Mongo, hand-built by a caller or assembled by
   * a future lane carries none of those guarantees. An unparsed duplicate row double-bills a camera
   * and an unparsed empty card produces a complete-looking invoice — both silently. The parse costs
   * one validation per invoice and buys back every guarantee the schema states.
   */
  const parsedPlanEntry = planCatalogueEntrySchema.safeParse(plan);
  if (!parsedPlanEntry.success) {
    return refusedCharge(
      'invalid_plan_input',
      `invalid plan catalogue entry: ${parsedPlanEntry.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  const parsedPlan = parsedPlanEntry.data;

  const parsedUsage = subscriptionChargeUsageSchema.safeParse(usage);
  if (!parsedUsage.success) {
    return refusedCharge(
      'invalid_usage_input',
      `invalid subscription charge input: ${parsedUsage.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  const { assignments, subscription } = parsedUsage.data;
  const { pinnedRateCardVersion, billingCadence } = subscription;

  /**
   * Checked before anything is said ABOUT the plan, because until the two agree on which plan is
   * being billed, every refusal below would name the wrong one.
   */
  if (subscription.planId !== parsedPlan.planId) {
    return refusedCharge(
      'subscription_plan_mismatch',
      `subscription ${subscription.subscriptionId} is sold on plan ${subscription.planId} but the plan given is ${parsedPlan.planId}`,
    );
  }

  /**
   * `none` is the one cadence with no charge to compute. D10 deleted the free tier outright, so
   * there is no recurring price to floor at and a number produced here would have no approved basis
   * at all. `monthly` and `yearly` are both billable and differ only by the term table above.
   */
  const cadence = parsedPlan.commercialTerms.billingCadence;
  if (cadence === 'none') {
    return refusedCharge(
      'billing_cadence_not_billable',
      `plan ${parsedPlan.planId} bills on cadence none; there is no recurring price to charge`,
    );
  }
  if (cadence !== billingCadence) {
    return refusedCharge(
      'billing_cadence_mismatch',
      `subscription is billed ${billingCadence} but plan ${parsedPlan.planId} publishes ${cadence}`,
    );
  }
  const term = TERM_MONTHS_BY_CADENCE[cadence satisfies BillableCadence];

  const usageBilling = parsedPlan.usageBilling;
  if (!usageBilling) {
    return refusedCharge(
      'plan_has_no_rate_card',
      `plan has no usage billing rate card: ${parsedPlan.planId}`,
    );
  }
  if (usageBilling.rateCardVersion !== pinnedRateCardVersion) {
    return refusedCharge(
      'rate_card_version_mismatch',
      `subscription pins rate card version ${pinnedRateCardVersion} but plan ${parsedPlan.planId} publishes ${usageBilling.rateCardVersion}`,
    );
  }
  const gst = parsedPlan.commercialTerms.gstInvoicing;
  if (gst.treatment === 'inclusive') {
    return refusedCharge(
      'gst_treatment_not_supported',
      `plan ${parsedPlan.planId} declares inclusive GST; this rate card is priced exclusive of tax`,
    );
  }

  /**
   * A duplicate (camera, service) pair is DEDUPLICATED rather than refused. An assignment is a fact
   * about a pair, not an event, so counting it twice would overbill; and the caller is a projection
   * over the camera/AI grid where the same pair legitimately arrives from more than one source
   * (two rules on one camera enabling the same service). Refusing would let a harmless upstream
   * duplicate block a customer's invoice.
   */
  const camerasByService = new Map<BillableAiService, Set<string>>();
  const unofferedServices = new Set<BillableAiService>();
  for (const assignment of assignments) {
    const offered = usageBilling.perCameraAiRates.some(
      (rate) => rate.service === assignment.service,
    );
    if (!offered) {
      unofferedServices.add(assignment.service);
      continue;
    }
    const cameras = camerasByService.get(assignment.service) ?? new Set<string>();
    cameras.add(assignment.cameraId);
    camerasByService.set(assignment.service, cameras);
  }
  if (unofferedServices.size > 0) {
    return {
      status: 'refused',
      failures: [...unofferedServices].sort().map((service) => ({
        code: 'service_not_in_rate_card' as const,
        reason: `plan ${parsedPlan.planId} does not offer AI service: ${service}`,
      })),
    };
  }

  const lineItems = usageBilling.perCameraAiRates
    .map((rate) => {
      const count = camerasByService.get(rate.service)?.size ?? 0;
      return {
        service: rate.service,
        assignments: count,
        unitPriceMinor: rate.unitPriceMinor,
        amountMinor: count * rate.unitPriceMinor,
      };
    })
    .filter((line) => line.assignments > 0);

  const usageSubtotalMinor = lineItems.reduce((total, line) => total + line.amountMinor, 0);
  /**
   * `commercialTerms.amountMinor` IS the monthly floor — reused deliberately rather than adding a
   * second floor field, because two fields for one number is how they drift apart. Starter is
   * 50000 paise (₹500), business 250000 (₹2,500).
   */
  const floorMinor = parsedPlan.commercialTerms.amountMinor;
  /**
   * Checked here as well as on the total below, deliberately. The total check alone would catch
   * every one of these — every amount here is <= the total — but it would report only the total,
   * so an operator handed a corrupt rate card would be told the bill is too large rather than which
   * number made it so. Each guard has its own mutation row for that reason.
   */
  const unsafeAmount = firstUnsafeAmount([
    ...lineItems.map((line) => line.amountMinor),
    usageSubtotalMinor,
    floorMinor,
  ]);
  if (unsafeAmount !== undefined) {
    return refusedCharge(
      'amount_exceeds_safe_range',
      `plan ${parsedPlan.planId} produces an amount outside the exact integer range: ${unsafeAmount}`,
    );
  }
  /** On an exact tie the floor did not have to be applied, so the basis is usage. */
  const chargedBasis = usageSubtotalMinor >= floorMinor ? 'usage' : 'floor';
  const monthlySubtotalMinor = chargedBasis === 'usage' ? usageSubtotalMinor : floorMinor;
  /**
   * THE ONLY LINE THE CADENCE CHANGES. The floor is applied per MONTH and then multiplied, which is
   * the owner's stated order ("the monthly computation runs, then x10"), and it is also what makes a
   * one-camera starter come out at the 5,000 + GST a year the owner implied: floor 500 a month, ten
   * of them. Multiplying first and flooring once against a yearly amount would need a second,
   * yearly floor field that does not exist.
   *
   * GST is then taken ONCE on the term rather than per month, which is the correct shape for one
   * payment carrying one taxable value. SIZED, so the next reader does not go hunting rupees: the
   * two orderings differ by AT MOST 5 paise, and by EXACTLY ZERO on every plan the owner's rate card
   * can express. `10 x round(x) - round(10 x)` is bounded by 5 for any x, and it is 0 whenever
   * `subtotal x rate / 10000` is a whole number of paise — at 1800 basis points that means any
   * subtotal divisible by 50, which every sum of ₹250 multiples and every ₹500/₹2,500 floor is. The
   * 5-paise case is real but needs a rate row no approved card carries; the pinned test uses 25
   * paise to exhibit it.
   */
  const subtotalMinor = monthlySubtotalMinor * term.billed;
  if (!Number.isSafeInteger(subtotalMinor)) {
    return refusedCharge(
      'amount_exceeds_safe_range',
      `plan ${parsedPlan.planId} bills ${monthlySubtotalMinor} for ${term.billed} months, which leaves the exact integer range: ${subtotalMinor}`,
    );
  }
  const taxRateBasisPoints = gst.treatment === 'not_applicable' ? 0 : gst.rateBasisPoints;
  const taxMinor = taxOnSubtotalMinor(subtotalMinor, taxRateBasisPoints);
  if (taxMinor === null) {
    return refusedCharge(
      'amount_exceeds_safe_range',
      `plan ${parsedPlan.planId} taxes ${subtotalMinor} at ${taxRateBasisPoints} basis points, which leaves the exact integer range`,
    );
  }
  const totalMinor = subtotalMinor + taxMinor;
  if (!Number.isSafeInteger(totalMinor)) {
    return refusedCharge(
      'amount_exceeds_safe_range',
      `plan ${parsedPlan.planId} produces a total outside the exact integer range: ${totalMinor}`,
    );
  }

  return {
    status: 'computed',
    charge: {
      planId: parsedPlan.planId,
      rateCardVersion: usageBilling.rateCardVersion,
      currency: parsedPlan.commercialTerms.currency,
      minBillableCameras: usageBilling.minBillableCameras,
      lineItems,
      usageSubtotalMinor,
      floorMinor,
      chargedBasis,
      monthlySubtotalMinor,
      billingCadence: cadence,
      monthsBilled: term.billed,
      monthsCovered: term.covered,
      subtotalMinor,
      taxRateBasisPoints,
      taxMinor,
      totalMinor,
    },
  };
}

type Assert<T extends true> = T;

/**
 * Compile-time assertions. They are never referenced, and that is the point: each one fails the
 * BUILD if the shape it names ever changes, so they cost nothing at runtime and cannot be
 * satisfied by a test that forgot to run.
 *
 * The leading underscore is not decoration. `@typescript-eslint/no-unused-vars` is configured here
 * with `varsIgnorePattern: /^_/u`, and the repo's pre-commit hook runs `eslint --max-warnings=0`,
 * so without it every commit that touches this file is refused. They carried no underscore until
 * now, which means the last change to this file landed with the hook bypassed.
 */
type _PlanIdRejectsArbitraryStrings = Assert<string extends PlanId ? false : true>;
type _EntitlementsHaveNoCameraCount = Assert<
  'cameraCount' extends keyof EntitlementSet ? false : true
>;
type _GrantsHaveNoRemovalOperation = Assert<
  'removeCapabilities' extends keyof OperatorEntitlementGrant ? false : true
>;
type _HoldsHaveNoAdditionOperation = Assert<
  'addCapabilities' extends keyof ComplianceEntitlementHold ? false : true
>;
type _UnresolvedHasNoEntitlementPayload = Assert<
  Extract<EntitlementResolution, { status: 'unresolved' }> extends { entitlements: unknown }
    ? false
    : true
>;
/**
 * The additive promise: a catalogue entry that predates usage billing still typechecks.
 *
 * It asserts OMISSION directly. The earlier form, `undefined extends
 * PlanCatalogueEntry['usageBilling']`, said only that the VALUE type includes `undefined`. Stated
 * precisely rather than dressed up: that form was not wrong here — a plain required `usageBilling`
 * breaks it too — but it is silent on one shape, a REQUIRED `usageBilling: PlanUsageBilling |
 * undefined`. Today `z.infer` cannot produce that shape, because Zod marks any key whose value
 * admits `undefined` as optional; it arrives the moment this type stops being pure `z.infer`.
 * Measured, not argued: under exactly that hand-written type the form below raises TS2344 and the
 * earlier form raises nothing.
 *
 * `Omit<…>` extending the whole entry is the property the additive promise actually names: an
 * object carrying every other field and no `usageBilling` key at all is still a
 * `PlanCatalogueEntry`. The runtime half is the "predates usage billing still parses" test.
 */
type _UsageBillingIsOptional = Assert<
  Omit<PlanCatalogueEntry, 'usageBilling'> extends PlanCatalogueEntry ? true : false
>;
type _RefusedChargeHasNoAmount = Assert<
  Extract<SubscriptionChargeResult, { status: 'refused' }> extends { charge: unknown }
    ? false
    : true
>;

#!/usr/bin/env node
/**
 * The billing mutation sweep, as one runnable command:
 *
 *     pnpm --filter @veyviz/integration-hub run test:mutations
 *
 * WHY IT IS COMMITTED RATHER THAN REPORTED. A table in a handoff saying "26 mutations, all RED" is
 * a claim a reviewer has to take on trust and cannot re-derive; the driver that produced it used to
 * live outside the repository and was deleted afterwards. This file is the evidence, and it goes
 * stale loudly — an anchor that no longer matches its file reports SKIPPED rather than passing.
 *
 * Each entry breaks ONE production property, runs the suite, expects RED, and restores the file
 * from HEAD. It therefore requires a COMMITTED, CLEAN worktree: it refuses to run otherwise, since
 * `git checkout --` would otherwise discard uncommitted work.
 *
 * Judged by EXIT CODE. `not ok` never appears in this repository's node:test output, so a driver
 * that greps for it reports every mutation green — that trap is recorded and this avoids it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVICE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(SERVICE, '../..');
const S = 'services/integration-hub/src';
const CONTRACTS = 'libs/contracts/src/billing-commands.ts';
const HEALTH = `${S}/health/integration-hub-health.controller.ts`;
const STATUS = `${S}/domain/subscription-status.ts`;
const SERVICE_TS = `${S}/billing.service.ts`;
const STORE = `${S}/mongo-billing.store.ts`;
const ADAPTER = `${S}/adapters/sandbox-payment-provider.ts`;
const MODE = `${S}/domain/payment-mode.ts`;
// THE MODEL WAS NEVER MUTATED, so deleting the partial unique index left the whole suite green:
// the race tests drive an in-memory store that mirrors the constraint, and nothing read the
// declaration back.
const MODEL = `${S}/models/subscription.model.ts`;

/** [label, file, find, replace] — `find` must be unique in the file. */
const MUTATIONS = [
  [
    'grace window 72h -> 720h',
    CONTRACTS,
    'BILLING_GRACE_HOURS = 72;',
    'BILLING_GRACE_HOURS = 720;',
  ],
  [
    'past_due removed from product-on',
    CONTRACTS,
    "  'past_due',\n] as const satisfies",
    '] as const satisfies',
  ],
  [
    'sandbox allowed in prod',
    MODE,
    "SANDBOX_ENVIRONMENTS = ['staging']",
    "SANDBOX_ENVIRONMENTS = ['staging', 'prod']",
  ],
  ['unset environment defaults to staging', MODE, "|| 'unset';", "|| 'staging';"],
  ['missing provider mode defaults to sandbox', MODE, "(raw || 'razorpay')", "(raw || 'sandbox')"],
  [
    'clock advance allowed everywhere',
    `${S}/domain/billing-clock.ts`,
    'if (!this.advanceable) {',
    'if (false) {',
  ],
  ['stale-event ordering deleted', STATUS, "input.source !== 'reconciliation' &&", 'false &&'],
  [
    'staleness widened back to <=',
    STATUS,
    '< Date.parse(state.lastAppliedEventAt)',
    '<= Date.parse(state.lastAppliedEventAt)',
  ],
  [
    'revoked mandate no longer blocks a renewal',
    STATUS,
    "if (state.mandateState === 'revoked') {\n        return refuse(\n          'mandate_revoked',\n          'a payment cannot be applied",
    "if (false) {\n        return refuse(\n          'mandate_revoked',\n          'a payment cannot be applied",
  ],
  [
    'a revoked mandate ref can be re-approved',
    STATUS,
    'if (state.revokedMandateRef && input.event.providerMandateRef === state.revokedMandateRef) {',
    'if (false) {',
  ],
  [
    'the revoked ref is not remembered',
    STATUS,
    'revokedMandateRef: input.event.providerMandateRef,',
    'revokedMandateRef: state.revokedMandateRef,',
  ],
  [
    'second failure restarts the grace window',
    STATUS,
    "if (state.status === 'past_due') {\n        // A second failure",
    'if (false) {\n        // A second failure',
  ],
  [
    'grace_elapsed allowed from any status',
    STATUS,
    "if (state.status !== 'past_due') {",
    'if (false) {',
  ],
  [
    'cancellation accepted from any status',
    STATUS,
    "if (state.status !== 'active' && state.status !== 'past_due') {",
    'if (false) {',
  ],
  [
    'a cancelled customer loses the period they paid for',
    STATUS,
    "if (status === 'cancelled') return now.getTime() < Date.parse(currentPeriodEnd);",
    "if (status === 'cancelled') return false;",
  ],
  [
    'a reconciliation advances the event clock',
    STATUS,
    "input.source === 'reconciliation'\n        ? { ...state, ...patch }",
    'false\n        ? { ...state, ...patch }',
  ],
  [
    'a reconciliation can restore a stopped subscription',
    STATUS,
    "if (state.status !== 'active' && state.status !== 'trialing' && state.status !== 'past_due') {",
    'if (false) {',
  ],
  ['notice index never advances', STATUS, 'let index = alreadyRaised;', 'let index = 0;'],
  [
    'signature verification skipped',
    SERVICE_TS,
    'if (!verified.ok) {\n      // NOTHING IS WRITTEN',
    'if (false) {\n      // NOTHING IS WRITTEN',
  ],
  [
    'provider label taken from the caller again',
    SERVICE_TS,
    'if (input.provider !== this.providerId) {',
    'if (false) {',
  ],
  [
    'signed tenant not checked against the request',
    SERVICE_TS,
    'if (event.tenantId !== input.tenantId) {',
    'if (false) {',
  ],
  [
    'subscription tenant not checked',
    SERVICE_TS,
    'if (record.tenantId !== event.tenantId) {',
    'if (false) {',
  ],
  [
    'unfinished inbox claim treated as duplicate',
    SERVICE_TS,
    "if (claim.state === 'settled') {",
    "if (claim.state !== 'claimed') {",
  ],
  [
    'a lost compare-and-set is reported as applied',
    SERVICE_TS,
    'if (!saved) {\n      // Another writer moved the aggregate',
    'if (false) {\n      // Another writer moved the aggregate',
  ],
  [
    'tenant-scoped read drops the tenant check',
    SERVICE_TS,
    'if (!record || record.tenantId !== tenantId) return null;',
    'if (!record) return null;',
  ],
  ['a tenant may hold two live subscriptions', SERVICE_TS, 'if (live) {', 'if (false) {'],
  [
    'a create for another tenant returns their row on the PRE-READ path',
    SERVICE_TS,
    'const owned = this.requireTenant(existing, request.tenantId);',
    'const owned = existing;',
  ],
  [
    'creation activates without a payment',
    SERVICE_TS,
    "      status: 'incomplete',\n      currentPeriodStart: request.currentPeriodStart,",
    "      status: 'active',\n      currentPeriodStart: request.currentPeriodStart,",
  ],
  [
    'reconciliation ignores the provider verdict',
    SERVICE_TS,
    "const providerSaysLive = snapshot.live && snapshot.mandateState === 'active';",
    'const providerSaysLive = true;',
  ],
  [
    'reconciliation invents an amount',
    SERVICE_TS,
    'const amountMinor = snapshot.lastPaymentAmountMinor;',
    'const amountMinor = snapshot.lastPaymentAmountMinor ?? 0;',
  ],
  [
    'reconciliation skips the ledger row',
    SERVICE_TS,
    'await this.store.recordPeriod({\n      subscriptionId: record.subscriptionId,',
    'void ({\n      subscriptionId: record.subscriptionId,',
  ],
  [
    'a store failure mid-sweep is silently ignored instead of alarming',
    SERVICE_TS,
    '        response.unreconciled += 1;\n      } finally {',
    '        void 0;\n      } finally {',
  ],
  [
    'a reconciliation that did not apply is silently ignored instead of alarming',
    SERVICE_TS,
    '        // it and why TypeScript narrows this branch to the answered case.\n        response.unreconciled += 1;',
    '        // it and why TypeScript narrows this branch to the answered case.',
  ],
  [
    'sweep lease is instant, so two sweepers collide',
    SERVICE_TS,
    'BILLING_SWEEP_LEASE_MS = 60_000;',
    'BILLING_SWEEP_LEASE_MS = 0;',
  ],
  [
    'event id no longer inside the signed material',
    ADAPTER,
    '.update(providerEventId)',
    ".update('')",
  ],
  [
    'replay window check removed',
    ADAPTER,
    'if (skewSeconds > SANDBOX_REPLAY_WINDOW_SECONDS) {',
    'if (false) {',
  ],
  ['empty signing key accepted', ADAPTER, 'if (!signingKey.trim()) {', 'if (false) {'],
  [
    'local arrival time used instead of the signed timestamp',
    SERVICE_TS,
    'eventOccurredAt(event, verified.signedAtIso)',
    'eventOccurredAt(event, now.toISOString())',
  ],
  ['inbox claim overwrites an existing row', STORE, '$setOnInsert:', '$set:'],
  [
    'the claim returns the post-update document',
    STORE,
    'upsert: true, new: false',
    'upsert: true, new: true',
  ],
  [
    'E11000 on a period is rethrown instead of accepted',
    STORE,
    'if (isDuplicateKeyError(error)) return false;',
    'if (false) return false;',
  ],
  [
    'E11000 on a create is rethrown instead of re-read',
    STORE,
    'if (!isDuplicateKeyError(error)) throw error;',
    'if (true) throw error;',
  ],
  [
    'the compare-and-set drops the version from the filter',
    STORE,
    '{ subscriptionId, version: expectedVersion },',
    '{ subscriptionId },',
  ],
  [
    'the lease predicate is dropped from the sweep query',
    STORE,
    '$or: [{ sweepLeaseExpiresAt: null }, { sweepLeaseExpiresAt: { $lte: input.now } }],',
    '',
  ],
  [
    'releasing a lease ignores who holds it',
    STORE,
    '{ subscriptionId, sweepLeaseHolder: holder },',
    '{ subscriptionId },',
  ],
  [
    'a stalled billing clock no longer fails the deep check',
    HEALTH,
    "stale ? 'fail' : 'pass'",
    "'pass'",
  ],
  [
    'a stalled sweep is downgraded to optional',
    HEALTH,
    "criticality: lastSweepAt === null ? 'optional' : 'required',",
    "criticality: 'optional' as const,",
  ],
  [
    'the probe stops distinguishing sandbox from a live provider',
    HEALTH,
    "status: mode === 'sandbox' ? 'warn' : 'pass',",
    "status: 'pass' as const,",
  ],
  [
    'readiness starts carrying the sweep check',
    HEALTH,
    'this.paymentModeCheck(),\n    ]);',
    'this.paymentModeCheck(),\n      this.sweepFreshnessCheck(),\n    ]);',
  ],
  [
    'a live provider mode falls back to the sandbox adapter',
    `${S}/integration-hub.module.ts`,
    '  throw new Error(',
    "  return new SandboxPaymentProvider('fallback');\n  throw new Error(",
  ],
  // --- round 3 ---
  [
    'the tenant is not rechecked after the create read-back',
    SERVICE_TS,
    'const owned = this.requireTenant(created.subscription, request.tenantId);',
    'const owned = created.subscription;',
  ],
  [
    'the tenant recheck accepts any tenant',
    SERVICE_TS,
    'return record.tenantId === tenantId ? record : null;',
    'return record;',
  ],
  [
    'a tenant conflict is answered as a successful create',
    SERVICE_TS,
    "if (created.state === 'tenantConflict') {",
    'if (false) {',
  ],
  [
    'the provider is never asked to create the subscription',
    SERVICE_TS,
    'provider = await this.provider.createSubscription(this.providerSubscriptionInput(record));',
    "provider = { providerSubscriptionRef: '', providerMandateRef: '' };",
  ],
  [
    'a failed provider creation is reported as success',
    SERVICE_TS,
    "        status: 'refused',\n        reason: `the payment provider could not create",
    "        status: 'created' as const,\n        reason: `the payment provider could not create",
  ],
  [
    'an abandoned signup never expires',
    SERVICE_TS,
    "if (live.status !== 'incomplete') return 'held';",
    "return 'held';",
  ],
  [
    'the expiry status guard is removed, so a live subscription reaches the provider',
    SERVICE_TS,
    "if (live.status !== 'incomplete') return 'held';",
    "if (false) return 'held';",
  ],
  [
    'the authorization window is ignored, so a live signup is expired at once',
    SERVICE_TS,
    "if (now.getTime() < expiresAt) return 'held';",
    "if (false) return 'held';",
  ],
  [
    'the sweep asks the provider only after running the dunning ladder',
    SERVICE_TS,
    "        const reconciliation = await this.tryReconcile(record, now);\n        if (reconciliation === 'reconciled') continue;",
    "        const reconciliation = 'no' as 'reconciled' | 'unreachable' | 'no';",
  ],
  [
    'the ledger row is written only when the transition accepts',
    SERVICE_TS,
    "    if (event.kind === 'subscription_renewed') {\n      await this.store.recordPeriod({",
    "    if (event.kind === 'subscription_renewed' && false) {\n      await this.store.recordPeriod({",
  ],
  [
    'the created event no longer saves the provider handle',
    STATUS,
    'providerSubscriptionRef: input.event.providerSubscriptionRef,',
    'providerSubscriptionRef: state.providerSubscriptionRef,',
  ],
  [
    'cancelled counts as holding the tenant slot forever',
    STATUS,
    "const FINISHED_STATUSES: readonly BillingSubscriptionStatus[] = ['incomplete_expired', 'cancelled'];",
    "const FINISHED_STATUSES: readonly BillingSubscriptionStatus[] = ['incomplete_expired'];",
  ],
  [
    'every status releases the tenant slot',
    STATUS,
    'return !FINISHED_STATUSES.includes(status);',
    'return false;',
  ],
  [
    'the derived live column is not maintained on a state write',
    STORE,
    '            // customer unable to ever subscribe again.\n            liveSubscription: isLiveSubscriptionStatus(next.status),',
    '            // customer unable to ever subscribe again.\n            liveSubscription: true,',
  ],
  [
    'the provider handle is not persisted on a state write',
    STORE,
    'providerSubscriptionRef: next.providerSubscriptionRef,\n            // Maintained on every state write',
    '// Maintained on every state write',
  ],
  [
    'a tenant-index duplicate is read back like a subscription-id duplicate',
    STORE,
    'if (!duplicateKeyIsSubscriptionId(error)) {',
    'if (false) {',
  ],
  [
    'an unrecognisable duplicate fails OPEN to the read-back path',
    STORE,
    "return Boolean(pattern && 'subscriptionId' in pattern);",
    "return !pattern || 'subscriptionId' in pattern;",
  ],
  [
    'the live lookup stops keying on the uniqueness predicate',
    STORE,
    'liveSubscription: true,\n      })',
    '})',
  ],
  // --- round 4 ---
  [
    'the tenant live-slot unique index is deleted outright',
    MODEL,
    'SubscriptionSchema.index(\n  { tenantId: 1 },\n  { unique: true, partialFilterExpression: { liveSubscription: true } },\n);',
    'SubscriptionSchema.index({ tenantId: 1 });',
  ],
  [
    'the tenant index loses its uniqueness',
    MODEL,
    '{ unique: true, partialFilterExpression: { liveSubscription: true } },',
    '{ partialFilterExpression: { liveSubscription: true } },',
  ],
  [
    'the tenant index loses its partial predicate, blocking every returning customer',
    MODEL,
    '{ unique: true, partialFilterExpression: { liveSubscription: true } },',
    '{ unique: true },',
  ],
  [
    'the period uniqueness that makes a retried sweep idempotent is dropped',
    `${S}/models/subscription-period.model.ts`,
    '{ unique: true }',
    '{}',
  ],
  [
    'the inbox uniqueness that makes a replayed webhook idempotent is dropped',
    `${S}/models/provider-event-inbox.model.ts`,
    '{ unique: true }',
    '{}',
  ],
  [
    'an unreachable provider advances dunning again',
    SERVICE_TS,
    "        if (reconciliation === 'unreachable') {\n          response.unreconciled += 1;\n          continue;\n        }",
    "        if (reconciliation === 'unreachable') {\n          response.unreconciled += 1;\n        }",
  ],
  [
    // THE ROUND-5 SHAPE, restored: check and decision as two operations again. A payment landing
    // between them wins the read and loses the write.
    'expiry goes back to check-then-write',
    SERVICE_TS,
    'const wrote = await this.store.expireAbandonedSubscription(',
    'const wrote = await this.store.saveSubscriptionState(',
  ],
  [
    'the expiry write drops its payment precondition',
    STORE,
    '{ subscriptionId, version: expectedVersion, firstPaymentAt: null },',
    '{ subscriptionId, version: expectedVersion },',
  ],
  [
    // THE ROUND-6 DEFECT, restored: the UPDATE OPERATOR form, whose BSON ordering puts Null below
    // Date so it does nothing at all against the null every new subscription starts with.
    'the payment marker goes back to the $min update operator',
    STORE,
    ".updateOne({ subscriptionId: row.subscriptionId }, [\n        { $set: { firstPaymentAt: { $min: ['$firstPaymentAt', row.periodStart] } } },\n      ])",
    '.updateOne({ subscriptionId: row.subscriptionId }, { $min: { firstPaymentAt: row.periodStart } })',
  ],
  [
    'the payment marker keeps the LATEST payment instead of the earliest',
    STORE,
    "{ $set: { firstPaymentAt: { $min: ['$firstPaymentAt', row.periodStart] } } },",
    "{ $set: { firstPaymentAt: { $max: ['$firstPaymentAt', row.periodStart] } } },",
  ],
  [
    'the payment guard runs after the provider cancellation again',
    SERVICE_TS,
    "if (live.firstPaymentAt || live.mandateCancelledInErrorAt) return 'held';",
    '',
  ],
  // --- round 7 ---
  [
    // The FIFTH fragment assertion, shipped inside the commit that fixed the other four:
    // `/incomplete_expired/` matched a reason that was wrong in every other respect.
    'the terminal refusal reason is wrong but still mentions the status',
    STATUS,
    'subscription is ${state.status} and cannot transition',
    'WRONG terminal reason for ${state.status}',
  ],
  [
    // The reason is a sentence a HUMAN acts on. Asserting a fragment of it stayed green while the
    // rest claimed a payment had been recorded, which this path cannot know.
    'the operator reason claims a payment was recorded',
    SERVICE_TS,
    "'cancelled at the payment provider and the expiry was then refused. Check whether a ' +",
    "'cancelled at the payment provider after a payment had already been recorded. ' +",
  ],
  [
    'a wrongly cancelled mandate is detected but not recorded',
    SERVICE_TS,
    'await this.store.markMandateCancelledInError(subscriptionId, now);',
    '',
  ],
  // --- round 8: detection on every post-cancellation refusal, not only the re-read ---
  [
    'a refused expiry after a cancellation is silently held again',
    SERVICE_TS,
    "return cancelledAtProvider ? this.recordCancelledInError(live.subscriptionId, now) : 'held';\n  }\n\n  /**\n   * Record that a mandate was cancelled",
    "return 'held';\n  }\n\n  /**\n   * Record that a mandate was cancelled",
  ],
  [
    'a refused transition after a cancellation is silently held',
    SERVICE_TS,
    "    if (expired.status !== 'applied') {\n      return cancelledAtProvider ? this.recordCancelledInError(live.subscriptionId, now) : 'held';\n    }",
    "    if (expired.status !== 'applied') return 'held';",
  ],
  [
    'the cancellation is never remembered, so no later refusal can detect it',
    SERVICE_TS,
    'cancelledAtProvider = true;',
    '',
  ],
  [
    'every refusal is reported as an incident, so the marker becomes noise',
    SERVICE_TS,
    "return cancelledAtProvider ? this.recordCancelledInError(live.subscriptionId, now) : 'held';\n  }\n\n  /**\n   * Record that a mandate was cancelled",
    'return this.recordCancelledInError(live.subscriptionId, now);\n  }\n\n  /**\n   * Record that a mandate was cancelled',
  ],
  [
    'a wrongly cancelled subscription is expired anyway',
    SERVICE_TS,
    "    await this.store.markMandateCancelledInError(subscriptionId, now);\n    return 'cancelled-in-error';",
    "    await this.store.markMandateCancelledInError(subscriptionId, now);\n    return 'expired' as 'cancelled-in-error';",
  ],
  [
    'a subscription already marked cancelled-in-error is cancelled again',
    SERVICE_TS,
    "if (live.firstPaymentAt || live.mandateCancelledInErrorAt) return 'held';",
    "if (live.firstPaymentAt) return 'held';",
  ],
  [
    'the wrong-cancellation marker keeps the LATEST incident instead of the first',
    STORE,
    "{ $set: { mandateCancelledInErrorAt: { $min: ['$mandateCancelledInErrorAt', at] } } },",
    "{ $set: { mandateCancelledInErrorAt: { $max: ['$mandateCancelledInErrorAt', at] } } },",
  ],
  [
    'a state write reports success when its filter matched nothing',
    STORE,
    'return result.matchedCount === 1;\n  }\n\n  /**\n   * The expiry write',
    'return true;\n  }\n\n  /**\n   * The expiry write',
  ],
  [
    'a pending cancellation is treated as cancelled',
    SERVICE_TS,
    "return result.status === 'cancelled';",
    'return true;',
  ],
  [
    'a completed cancellation is treated as pending, so nobody can ever expire',
    SERVICE_TS,
    "return result.status === 'cancelled';",
    'return false;',
  ],
  [
    'the payment marker is never written at all',
    STORE,
    '    await this.subscriptions\n      .updateOne({ subscriptionId: row.subscriptionId }, [',
    '    await Promise.resolve([',
  ],
  [
    'a failed cancellation is no longer reconciled, so the customer is stranded',
    SERVICE_TS,
    "const snapshot = await this.provider.getSubscription({ providerSubscriptionRef });\n        return !snapshot.live && snapshot.mandateState !== 'active';",
    'return false;',
  ],
  [
    'reconciliation accepts a still-live mandate as cancelled',
    SERVICE_TS,
    "return !snapshot.live && snapshot.mandateState !== 'active';",
    'return true;',
  ],
  [
    'expiry releases the slot without cancelling at the provider',
    SERVICE_TS,
    'await this.provider.cancelSubscription({',
    'await Promise.resolve({',
  ],
  [
    'a failed provider cancellation expires the subscription anyway',
    SERVICE_TS,
    "if (!(await this.cancelAtProvider(live))) return 'held';",
    'await this.cancelAtProvider(live);',
  ],
  [
    'the sandbox adapter stops returning anywhere to pay',
    ADAPTER,
    'authorizationUrl: `veyviz-sandbox://mandate/${encodeURIComponent(input.subscriptionId)}`,',
    '',
  ],
  [
    'a resumed signup is never sent back to the payment page',
    SERVICE_TS,
    "if (record.status !== 'incomplete' || record.mandateState !== 'pending_customer_approval') {",
    'if (true) {',
  ],
  [
    'an active customer is invited to authorise a second mandate',
    SERVICE_TS,
    "if (record.status !== 'incomplete' || record.mandateState !== 'pending_customer_approval') {",
    'if (false) {',
  ],
];

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function runSuite() {
  return (
    spawnSync('npx', ['pnpm@9.12.3', 'run', 'test'], {
      cwd: SERVICE,
      shell: true,
      encoding: 'utf8',
    }).status ?? 1
  );
}

const dirty = git('status', '--porcelain').trim();
if (dirty) {
  console.error('Refusing to run: the worktree has uncommitted changes.');
  console.error('Every mutation is undone with `git checkout --`, which would discard them.');
  process.exit(2);
}

const results = [];
let green = 0;
let skipped = 0;

for (const [label, file, find, replace] of MUTATIONS) {
  const abs = path.join(ROOT, file);
  const before = readFileSync(abs, 'utf8');
  const crlf = before.includes('\r\n');
  const from = crlf ? find.replace(/\n/g, '\r\n') : find;
  const to = crlf ? replace.replace(/\n/g, '\r\n') : replace;

  const occurrences = before.split(from).length - 1;
  if (occurrences !== 1) {
    // A stale anchor is reported, never silently passed over: an anchor that stopped matching is a
    // mutation nobody is running any more, which is the same as a test nobody runs.
    skipped += 1;
    results.push(`SKIPPED (${occurrences} matches) ${label}`);
    console.log(results.at(-1));
    continue;
  }

  writeFileSync(abs, before.replace(from, to), 'utf8');
  const status = runSuite();
  git('checkout', '--', file);

  if (status === 0) green += 1;
  results.push(`${status === 0 ? 'GREEN <-- NOT CAUGHT' : 'RED'}     ${label}`);
  console.log(results.at(-1));
}

const control = runSuite();
console.log('');
console.log('=== BILLING MUTATION SWEEP ===');
for (const line of results) console.log(line);
console.log('');
console.log(`mutations:  ${MUTATIONS.length}`);
console.log(`red:        ${MUTATIONS.length - green - skipped}`);
console.log(`green:      ${green}`);
console.log(`skipped:    ${skipped}`);
console.log(`control:    ${control === 0 ? 'GREEN' : 'RED'}`);

// A green mutation, a stale anchor, or a control that does not pass are all failures: each one
// means the table above is not evidence of what it claims.
process.exit(green === 0 && skipped === 0 && control === 0 ? 0 : 1);

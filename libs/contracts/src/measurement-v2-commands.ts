/**
 * Pack-14 V2 measurement internal-RPC command names.
 *
 * Registered handlers and senders enter the generated catalog in their implementation slice.
 * `libs/contracts/src/generated/internal-command-catalog.ts` is derived from
 * `artifacts/architecture/latest/architecture-inventory.json`, which is built by scanning source
 * for registered HANDLERS and gateway SENDERS. A declaration alone ships no listener or caller.
 * The catalog regenerates in the phase that adds a handler, and the RPC adapter
 * moves with it in the same change, per the repo's standing cross-service rule.
 *
 * They are declared now so the phase that DOES wire them cannot rename them by accident, and so
 * a reviewer can see the whole intended surface before any of it is built.
 *
 * Naming follows `billing-commands.ts`: the BOUNDED CONTEXT, not the process. `analytics.*` here
 * means the measurement authority, which is where the durable inbox, state, rollups and episodes
 * live per ADR-009 decision 1 — not the analytics screens.
 */

/** Topology → Analytics: the durable configuration projection Analytics validates frames against. */
export const MEASUREMENT_V2_TOPOLOGY_COMMANDS = {
  /** Push the active binding + rule revision set for one camera. Idempotent on revision identity. */
  projectConfiguration: 'analytics.measurement-config.project',
  /** Analytics asks for the current projection after a restart or a detected gap. */
  reconcileConfiguration: 'analytics.measurement-config.reconcile',
} as const;

/** Ingest doors. Both Redis and HTTP normalize into the SAME inbox, so both answer the same
 * `MeasurementIngestOutcome` vocabulary — see `@veyviz/shared` `MEASUREMENT_INGEST_RESULTS`. */
export const MEASUREMENT_V2_INGEST_COMMANDS = {
  submitFrame: 'analytics.measurement-frame.submit',
  submitFrameDurable: 'analytics.measurement-frame.submit-durable.v1',
  submitAssignedFrame: 'analytics.measurement-frame.submit-assigned.v1',
  submitCrossingObservation: 'analytics.crossing-observation.submit',
  submitFrameBatch: 'analytics.measurement-frame.submit-batch',
} as const;

/**
 * Analytics → Alerts: episode lifecycle.
 *
 * There is NO cross-service transaction here and there must never be one (appendix 8): Analytics
 * and Alerts hold separate database authorities, so the chain is per-service transactions joined by
 * an idempotent outbox. The idempotency key is `tenantId + ruleId + episodeId`.
 */
export const MEASUREMENT_V2_EPISODE_COMMANDS = {
  openEpisode: 'alerts.rule-episode.open',
  /** A subsequent qualifying measurement updates the same episode without another notification. */
  observeEpisode: 'alerts.rule-episode.observe',
  closeEpisode: 'alerts.rule-episode.close',
} as const;

export const MEASUREMENT_V2_COMMANDS = {
  ...MEASUREMENT_V2_TOPOLOGY_COMMANDS,
  ...MEASUREMENT_V2_INGEST_COMMANDS,
  ...MEASUREMENT_V2_EPISODE_COMMANDS,
} as const;

export type MeasurementV2Command =
  (typeof MEASUREMENT_V2_COMMANDS)[keyof typeof MEASUREMENT_V2_COMMANDS];

/**
 * The alert-creation idempotency key, in one place so producer and consumer cannot disagree.
 *
 * THE SEPARATOR IS ESCAPED, and that is not decoration. A plain `${a}:${b}:${c}` over an
 * unrestricted charset is not injective: `('t', 'r:1', 'ep')` and `('t', 'r', '1:ep')` produce the
 * identical string, and this key decides whether a customer gets one alert or two. Escaping `\` and
 * `:` inside each component makes distinct triples produce distinct keys for ANY input, so no
 * charset rule has to be remembered by every future caller.
 *
 * Alerts solves the same problem by hashing a canonical JSON payload
 * (`services/alerts/src/app.service.ts:2570-2576`). That is not available here: this module is
 * re-exported by `libs/contracts/src/index.ts`, which is bundled into `apps/web`, and importing
 * `node:crypto` would break the browser build — the same reason that barrel refuses to re-export
 * `direct-feed-ticket`. Escaping is injective without a hash, needs no import at all, and keeps the
 * key readable in the common case: clean components still render `t1:r1:ep1`.
 *
 * No producer exists yet (Phase A ships names only), which is exactly why it is cheap to fix now.
 */
export function measurementV2AlertIdempotencyKey(
  tenantId: string,
  ruleId: string,
  episodeId: string,
) {
  // One character class covers both, so a backslash cannot be escaped twice.
  return [tenantId, ruleId, episodeId]
    .map((component) => component.replace(/[\\:]/g, (character) => `\\${character}`))
    .join(':');
}

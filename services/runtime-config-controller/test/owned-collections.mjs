import { TENANT_PURGE_OWNED_COLLECTIONS } from '@veyviz/contracts';

/**
 * The three collections this store owns, DERIVED from the purge catalog rather than restated.
 *
 * WHY IT IS NOT A LITERAL LIST HERE. `readPurgeResult` (services/tenancy/src/purge/tenant-purge.ts)
 * refuses a purge reply whose `deleted` map does not name every collection its owner is declared to
 * own, and topology relays these keys verbatim. A key renamed in this store but not in the catalog is
 * a purge that fails as `purge_reply_unreadable` on the live cell — so the test must compare the
 * store against the catalog, not against a third copy of the same list that drifts with neither.
 *
 * WHY IT READS TOPOLOGY'S ENTRY. This authority declares `tenantPurgeDelegatedTo: 'topology'`, so the
 * catalog folds its collections into the delegate's list; there is no `runtime-config.tenant.purge`
 * command to look up. The prefix filter is the fold read backwards, and it fails SAFE in both
 * directions: a runtime-config collection renamed off the prefix drops out here and the store's reply
 * then has a key too many, and one added to the catalog appears here before the store returns it.
 */
export const RUNTIME_CONFIG_OWNED_COLLECTIONS = TENANT_PURGE_OWNED_COLLECTIONS[
  'topology.tenant.purge'
].filter((name) => name.startsWith('runtimeConfig'));

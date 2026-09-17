import type { TenantPurgeResult } from '@veyviz/contracts';

/**
 * The runtime-config half of a tenant purge — real now, and driven by `services/topology` rather
 * than by the tenancy purge driver.
 *
 * WHY NOT BY THE DRIVER. `services/runtime-config-controller` is a plain Kubernetes controller: it
 * registers no `@MessagePattern`, opens no internal-RPC listener, and the one Service it publishes
 * (`runtime-config-controller`, port 4012) is an HTTP port. The tenancy purge driver speaks Nest TCP
 * to `<OWNER>_SERVICE_HOST`/`_PORT` and nothing else, deliberately — one transport, derived from the
 * command rather than tabulated against it. So `runtime-config` is not an addressable purge owner,
 * and it no longer claims to be: `TENANT_PURGE_COMMANDS` in `@veyviz/contracts` does not list it, and
 * `SERVICE_DATABASE_AUTHORITIES` records the delegation on the authority itself
 * (`tenantPurgeDelegatedTo: 'topology'`) so the ownership map stays true rather than silent.
 *
 * WHY TOPOLOGY. It is the only internal-RPC speaker that already holds `RUNTIME_CONFIG_INTERNAL_TOKEN`,
 * is already admitted by this controller's NetworkPolicy on 4012, and already calls this exact door
 * (`services/topology/src/services/runtime-config-refresh.owner.ts`). It is also where every byte in
 * these collections comes from. Nothing in the deployment had to change to make the purge reachable.
 *
 * THE PREVIOUS VERSION OF THIS FILE REFUSED EVERY TIME, and it was right to, given what the contract
 * then declared: `runtimeConfigRefreshState` (a single `_id: 'global'` document with no tenant
 * dimension), `topologySyncEvents` and `syncCounters` (both `services/topology`'s collections, in
 * `services/topology`'s database). None of the three could be honestly counted from here. The fix was
 * not to write a handler for that list — it was to correct the list. The two topology collections are
 * declared and purged by `topology.tenant.purge`; the global refresh state is declared by nobody
 * because no tenant owns any of it; and the three collections this store really does keep per tenant
 * are what this function deletes.
 */

export interface RuntimeConfigTenantPurgeStore {
  purgeTenant(tenantId: string): Promise<Record<string, number>>;
}

export async function purgeRuntimeConfigTenant(
  store: RuntimeConfigTenantPurgeStore,
  tenantId: string,
): Promise<TenantPurgeResult> {
  const trimmed = tenantId.trim();
  if (!trimmed) {
    return { ok: false, reason: 'runtime_config_purge_tenant_id_required' };
  }
  try {
    return { ok: true, deleted: await store.purgeTenant(trimmed) };
  } catch (error) {
    // Retryable: the store being unreachable is the same transient this controller's every other
    // Mongo call sees, and the caller re-drives the whole purge step. A partial delete is safe to
    // repeat — each collection is cleared by an independent `deleteMany` on the same filter.
    return {
      ok: false,
      reason: `runtime_config_purge_store_unavailable: ${
        error instanceof Error ? error.message : 'unknown error'
      }`,
      retryable: true,
    };
  }
}

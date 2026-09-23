/** Wake policy reconciliation after authorized demand has been persisted. */
export function createSdDemandNotifier(
  internalToken: string,
  baseUrl = process.env.RUNTIME_CONFIG_OWNER_BASE_URL || 'http://runtime-config-controller:4012',
  fetcher: typeof fetch = fetch,
) {
  return async (): Promise<void> => {
    const response = await fetcher(
      `${baseUrl.replace(/\/$/, '')}/runtime-config/sd-demand/reconcile`,
      {
        method: 'POST',
        headers: { 'x-veyviz-internal-token': internalToken },
        signal: AbortSignal.timeout(1500),
      },
    );
    // During staged rollout cameras retain streaming and this controller is off.
    if (response.status === 503) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (body?.error === 'sd_demand_disabled') return;
    }
    if (!response.ok) throw new Error('sd_demand_wakeup_failed');
  };
}

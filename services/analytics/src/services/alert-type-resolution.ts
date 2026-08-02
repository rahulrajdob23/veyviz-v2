// Deep path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS,
// so taking one symbol off it loads all 46 modules into this pod.
import {
  selectAlertTypeForScope,
  type AlertTypeScopeSelector,
} from '@veyviz/shared/dist/domain/alert-type-scope';

export type AlertTypeDefinitionLike = {
  key?: string;
  category?: string;
  defaultSeverity?: string;
  enabled?: boolean;
  thresholds?: { low?: number; medium?: number; high?: number };
  scope?: AlertTypeScopeSelector;
  /**
   * Read, not sent: a rule never puts recipients on the wire — `alerts.create`
   * resolves them from this same row. It is here so a rule can tell whether the
   * severity it is about to raise would reach a phone.
   */
  notifications?: {
    whatsapp?: string[];
    email?: string[];
    notifyOnSeverities?: string[];
  };
};

/**
 * Picks the alert-type row that governs one site.
 *
 * Both watchers used to take the first row with a matching key and apply it to
 * every site in the tenant, so a site with its own severity, its own threshold or
 * its own "switch this off here" got the tenant-wide row instead. An operator who
 * turned a rule off for one noisy site turned it off nowhere, and one who raised
 * the severity for a critical site raised it nowhere.
 *
 * Selection is delegated to `selectAlertTypeForScope`, the same function the alerts
 * service uses, so both sides agree on which row wins. Matching only `scope.siteIds`
 * here — as this did before — silently treated a row scoped to cameras, zones,
 * floors or connectors as the unscoped tenant row and applied it to every site,
 * which is the exact bug the shared helper exists to prevent.
 */
export function resolveAlertTypeForSite(
  alertTypes: unknown,
  key: string,
  siteId: string | undefined,
  shippedDefault: AlertTypeDefinitionLike | undefined,
): AlertTypeDefinitionLike | undefined {
  const rows = Array.isArray(alertTypes)
    ? (alertTypes as AlertTypeDefinitionLike[]).filter((entry) => entry?.key === key)
    : [];
  const trimmedSiteId = siteId?.trim();
  const definition =
    selectAlertTypeForScope(rows, { siteId: trimmedSiteId || undefined }) ?? undefined;
  // `enabled: false` is how an operator switches a rule off, and it is the only
  // thing that silences it. A tenant with no row at all has not switched anything
  // off — it was provisioned before the taxonomy entry existed — so it gets the
  // shipped default rather than nothing.
  if (definition) return definition.enabled === false ? undefined : definition;
  return shippedDefault;
}

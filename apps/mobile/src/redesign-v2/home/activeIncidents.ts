import type { CanonicalIncident } from '../../services/canonicalModels';
import type { MobileApiError, MobileApiResult } from '../../services/mobileApiClient';

export const HOME_INCIDENT_PAGE_SIZE = 50;
const MAX_PAGES = 4;

// The owner total describes active grouped incidents, never the detections in a page.
export async function loadActiveIncidentPages(fetchPage: (page: number) => Promise<MobileApiResult<CanonicalIncident[]>>) {
  const first = await fetchPage(1);
  const rows: CanonicalIncident[] = [];
  let failed = false;
  let error: MobileApiError | undefined;
  let total: number | null = null;
  const consume = (result: MobileApiResult<CanonicalIncident[]>, page: number) => {
    if (!result.ok) {
      failed = true;
      if (!error || result.error.status === 401 || result.error.status === 403) error = result.error;
      return;
    }
    const meta = result.meta;
    const valid = meta.page === page && meta.limit === HOME_INCIDENT_PAGE_SIZE &&
      Number.isSafeInteger(meta.total) && Number(meta.total) >= 0 &&
      (meta.completeness === 'complete' || meta.completeness === 'partial');
    if (!valid || (total !== null && meta.total !== total)) failed = true;
    else if (total === null) total = Number(meta.total);
    const expected = total === null ? null : Math.min(HOME_INCIDENT_PAGE_SIZE, Math.max(0, total - (page - 1) * HOME_INCIDENT_PAGE_SIZE));
    if (expected === null || result.data.length !== expected) failed = true;
    for (const row of result.data) {
      if (typeof row.incidentId !== 'string' || !row.incidentId.trim() || row.incidentStatus !== 'active') { failed = true; continue; }
      rows.push(row);
    }
  };
  consume(first, 1);
  if (total !== null && !failed) {
    const pages = Math.min(MAX_PAGES, Math.ceil(total / HOME_INCIDENT_PAGE_SIZE));
    const later = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => fetchPage(i + 2)));
    later.forEach((result, i) => consume(result, i + 2));
  }
  const unique = Array.from(new Map(rows.map(row => [row.incidentId, row])).values());
  const complete = !failed && total !== null && total <= MAX_PAGES * HOME_INCIDENT_PAGE_SIZE && unique.length === total;
  if (unique.length !== rows.length || (total !== null && total <= MAX_PAGES * HOME_INCIDENT_PAGE_SIZE && unique.length !== total)) failed = true;
  return { rows: unique, total: failed ? null : total, complete, failed, error };
}

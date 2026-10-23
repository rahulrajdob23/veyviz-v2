import type { TFunction } from 'i18next';
// apps/mobile/src/redesign-v2/home/homeProjection.ts
//
// Turns loaded API payloads into one view model without inventing anything, and carries
// forward which sources could not be read.
//
import {
  attentionFromAlert,
  attentionFromIncident,
  attentionFromCameraFault,
  rankAttention,
  summariseAttention,
  type AttentionItem,
} from './attentionRanking';
import { readString, type CameraHealth, type NameMaps } from '../state/records';
import { readCameraHealth } from './records';

// Same fallback contract as the owner: unusable site zones defer to device, then UTC.
export function validSiteTimezone(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() }).format(0);
    return value.trim();
  } catch { return undefined; }
}
export type SiteTone = 'healthy' | 'warning' | 'danger' | 'unknown';

// One camera as the Site overview lists it. A camera nobody could name is left out
// entirely rather than listed by its identifier, so this always carries a real name.
export type SiteCamera = {
  id: string;
  name: string;
  health: CameraHealth | null;
};

export type SiteSummary = {
  id: string;
  name: string;
  timezone?: string;
  camerasOnline: number | null;
  camerasKnownOnline?: number | null;
  camerasStatusNotReported?: number | null;
  camerasTotal: number | null;
  openAlerts: number | null;
  tone: SiteTone;
  // The site's own cameras, which are the main content of the Site overview screen.
  cameras: SiteCamera[];
};

export type HomeModel = {
  summary: string;
  summaryForLanguage?: (t: TFunction<'home'>, locale: string) => string;
  incidentWindow?: { from: number; to: number };
  incidentsToday?: number | null;
  incidentCountState?: 'complete' | 'incomplete' | 'error';
  incidentCountRetryable?: boolean;
  openIncidentsToday?: number | null;
  activeIncidentTotal?: number | null;
  attention: AttentionItem[];
  // How many of the attention rows cannot wait until morning. The design puts this in
  // the section header so the list is triaged before it is read (prototype line 238).
  // Null when it cannot be established, because "50 urgent" counted from a fifty-row page
  // is a portfolio claim the page cannot support.
  urgentCount: number | null;
  camerasOnline: number | null;
  camerasKnownOnline?: number | null;
  camerasStatusNotReported?: number | null;
  camerasTotal: number | null;
  // The camera page was capped, so camerasTotal is a floor. Render it as `50+`.
  camerasPartial: boolean;
  openAlerts: number | null;
  // null when no site's health could be established. Unknown is never zero.
  sitesNeedingAttention: number | null;
  // How many sites the tenant has, counting the ones that could not be named. `sites`
  // below only carries the ones this app can show, so counting that array reports a
  // 6-site business as having 4. Null when the site page was capped, because page one
  // is a floor and not a total.
  siteCount: number | null;
  sites: SiteSummary[];
  // Human labels of everything Home could not read this load. Empty means complete.
  unavailable: string[];
};

// The alert status vocabulary is 'new' | 'ack' | 'closed' (libs/shared/src/domain/alert.ts:48).
// There is no 'open'. This asked for one anyway, so it matched nothing: production's
// all-time rollup for this tenant is `new: 77, ack: 1` and Home reported no open alerts
// at all while 77 high-severity alerts sat unread.
//
// 'Open' is therefore defined by what it is not. 'closed' is the only status that means
// the work is finished, so anything else - including a status added by a future server -
// still needs the owner's attention. An unreadable status is not claimed either way and
// is not counted, because inventing an open alert is as wrong as hiding one.
const CLOSED_STATUS = 'closed';

// The two severities the design paints in the danger colour. SEVERITY_RANK in
// attentionRanking.ts ranks these 0 and 1, and attentionTone calls exactly these urgent -
// the two must agree, or the badge counts a different population from the cards below it.
const URGENT_SEVERITIES: ReadonlySet<string> = new Set(['critical', 'high']);

function isOpen(alert: unknown): boolean {
  // 'status' only: projectedAlertSchema is .strict() and has no 'state'.
  const status = readString(alert, 'status');
  return status !== null && status !== CLOSED_STATUS;
}

// Online is counted only when every row's health actually parsed. Requiring just one
// readable status used to turn a partial join into a confident exact answer: one
// camera matched against the live endpoint and one not (the second simply missing
// from that response) read as "1 of 2 online" - a real count for the one camera that
// answered, dressed up as the site's whole picture. The second camera's health is not
// zero and not known; the honest total is "we do not know", not "1".
function countOnline(rows: unknown[]): number | null {
  const states = rows.map(readCameraHealth);
  return states.length > 0 && states.every((state) => state !== null)
    ? states.filter((state) => state === 'online').length
    : null;
}

export function cameraOnlineMetric(summary: {
  camerasOnline: number | null;
  camerasTotal: number | null;
  camerasPartial?: boolean;
  camerasKnownOnline?: number | null;
  camerasStatusNotReported?: number | null;
}, t?: TFunction<'home'>, locale = 'en') {
  const known = summary.camerasKnownOnline;
  const unknown = summary.camerasStatusNotReported;
  const partialHealth = summary.camerasOnline === null && summary.camerasTotal !== null && !summary.camerasPartial && known != null && unknown != null;
  const totalValue = summary.camerasTotal === null ? undefined : `${new Intl.NumberFormat(locale).format(summary.camerasTotal)}${summary.camerasPartial ? '+' : ''}`;
  const total = totalValue === undefined ? undefined : t ? t('ofTotal', { total: totalValue }) : `of ${totalValue}`;
  return {
    label: t ? t(partialHealth ? known === 0 ? 'confirmedOnline' : 'knownOnline' : 'camerasOnline') : partialHealth ? (known === 0 ? 'Confirmed online' : 'Known online') : 'Cameras online',
    value: partialHealth ? known : summary.camerasOnline,
    caption: partialHealth ? t ? t('cameraCaptionUnknown', { total: totalValue, count: unknown ?? 0, number: new Intl.NumberFormat(locale).format(unknown ?? 0) }) : `${total} · ${unknown} statuses not reported` : total,
  };
}

function toneForSite(openAlerts: number, faultyCameras: number, known: boolean): SiteTone {
  // A fault outranks ignorance: a camera the server reports as offline or degraded is a
  // fact even when the rest of the picture is not. But "healthy" is a claim, so it
  // needs `known`.
  if (openAlerts > 0) return 'danger';
  if (faultyCameras > 0) return 'warning';
  if (!known) return 'unknown';
  return 'healthy';
}

export function projectHome(input: {
  names: NameMaps;
  sites: unknown[];
  cameras: unknown[];
  alerts: unknown[];
  // Server-computed rollup from getAlertAggregate; null when it could not be read.
  // bySeverity is optional because it is only needed for the urgent badge and an older
  // gateway may not send it. Production does: the captured rollup carries
  // bySeverity high:77 medium:1 alongside byStatus new:77 ack:1.
  alertAggregate: {
    byStatus: Array<{ status: string; count: number }>;
    bySeverity?: Array<{ severity: string; count: number }>;
  } | null;
  activeIncidents?: unknown[];
  activeIncidentTotal?: number | null;
  activeIncidentsComplete?: boolean;
  // Human labels of sources whose fetch failed, e.g. ['alerts'].
  failed: readonly string[];
  // Which lists came back at the server page cap, so their counts are floors.
  capped: { sites: boolean; cameras: boolean; alerts: boolean };
  incidentsToday?: number | null;
  incidentCountState?: 'complete' | 'incomplete' | 'error';
  incidentCountRetryable?: boolean;
  openIncidentsToday?: number | null;
  incidentWindow?: { from: number; to: number };
  cameraInventoryComplete?: boolean;
  cameraInventoryTotal?: number | null;
}): HomeModel {
  const { names, sites, cameras, alerts, alertAggregate, failed, capped } = input;
  const grouped = input.activeIncidents !== undefined;
  const attentionRows = grouped ? input.activeIncidents!.filter(row => readString(row, 'incidentStatus') === 'active') : alerts.filter(isOpen);
  const collectionComplete = grouped ? input.activeIncidentsComplete === true : !capped.alerts && !failed.includes('alerts');

  // A count is only claimed when there was something to count. Otherwise it stays unknown.
  // When the page was capped the number is a floor, which `camerasPartial` says out loud
  // so the screen can render "50+" instead of a total the payload does not support.
  const completeCameraInventory = input.cameraInventoryComplete === true && !capped.cameras && !failed.includes('cameras');
  const confirmedEmpty = completeCameraInventory && input.cameraInventoryTotal === 0 && cameras.length === 0;
  const camerasTotal = cameras.length > 0 ? cameras.length : confirmedEmpty ? 0 : null;
  const currentCameraStatus = !capped.cameras && !failed.includes('cameras') && !failed.includes('camera status');
  const camerasOnline = confirmedEmpty ? 0 : currentCameraStatus ? countOnline(cameras) : null;
  const camerasKnownOnline = confirmedEmpty ? 0 : currentCameraStatus && cameras.length > 0 ? cameras.filter((camera) => readCameraHealth(camera) === 'online').length : null;
  const camerasStatusNotReported = confirmedEmpty ? 0 : currentCameraStatus && cameras.length > 0 ? cameras.filter((camera) => readCameraHealth(camera) === null).length : null;

  // The headline open-alert count is the server's rollup. Counting the alerts list
  // instead would silently cap the headline at one page of 50 and call it the total.
  //
  // Summed across every status except 'closed', for the same reason isOpen is written as
  // a negation: there is no 'open' bucket in the rollup to look up. Searching for one
  // returned undefined and the headline read as unknown against a rollup that plainly
  // said 77 new and 1 acknowledged. An empty byStatus array stays null - no bucket to
  // sum is not a rollup that counted zero.
  const openBuckets = alertAggregate?.byStatus.filter((entry) => entry.status !== CLOSED_STATUS);
  const openAlerts = grouped ? input.activeIncidentTotal ?? null : openBuckets?.length
    ? openBuckets.reduce((total, entry) => total + entry.count, 0)
    : null;

  const siteSummaries: SiteSummary[] = [];
  for (const site of sites) {
    const id = readString(site, 'id', 'siteId');
    // listSites is the one endpoint that genuinely carries a human name (ground truth section 1).
    const name = readString(site, 'name', 'label', 'displayName');
    // A site we cannot name would have to be shown as an identifier, so it is omitted.
    if (!id || !name) continue;

    const siteCameras = cameras.filter((camera) => readString(camera, 'siteId') === id);
    const siteEmpty = completeCameraInventory && siteCameras.length === 0 &&
      (confirmedEmpty || (cameras.length > 0 && input.cameraInventoryTotal === cameras.length && cameras.every((camera) => readString(camera, 'siteId') !== null)));
    const siteAlerts = attentionRows.filter(row => readString(row, 'siteId') === id);
    // Offline and degraded are both faults. Only a status that could not be read at all
    // is unknown, and unknown is never counted as a fault.
    const faulty = siteCameras.filter((camera) => {
      const health = readCameraHealth(camera);
      return health === 'offline' || health === 'degraded';
    }).length;
    // Health may only be claimed when every source answered in full and this site's own
    // cameras all answered too - not merely one of them. Requiring only one used to let
    // a site with two cameras, one matched against the live endpoint and one not, read
    // as "healthy": the unmatched camera's status is not known to be fine, it is simply
    // not known, and a partial join must not be allowed to look like a complete one.
    const cameraHealthKnown =
      siteCameras.length === 0 || siteCameras.every((camera) => readCameraHealth(camera) !== null);
    const known =
      failed.length === 0 &&
      !capped.cameras &&
      !capped.alerts &&
      cameraHealthKnown &&
      (siteCameras.length > 0 || siteAlerts.length > 0);

    siteSummaries.push({
      id,
      name,
      timezone: validSiteTimezone(readString(site, 'timezone')),
      // A capped camera page cannot be attributed per site: whatever share of the 50
      // rows landed here understates the site, so the counts are withheld rather than
      // stated as totals. The fault count above still stands, because a camera that did
      // arrive and is down is a fact.
      camerasTotal: !capped.cameras && siteCameras.length > 0 ? siteCameras.length : siteEmpty ? 0 : null,
      camerasOnline: siteEmpty ? 0 : currentCameraStatus ? countOnline(siteCameras) : null,
      camerasKnownOnline: siteEmpty ? 0 : currentCameraStatus && siteCameras.length > 0 ? siteCameras.filter((camera) => readCameraHealth(camera) === 'online').length : null,
      camerasStatusNotReported: siteEmpty ? 0 : currentCameraStatus && siteCameras.length > 0 ? siteCameras.filter((camera) => readCameraHealth(camera) === null).length : null,
      // Exactly the same rule for alerts, and for the same reason. This printed the
      // share of one fifty-row page that happened to land at this site and called it
      // the site's total - "12 need attention" over a site with thirty. The portfolio
      // headline above already reads the server's own rollup; there is no per-site
      // rollup to read, so when the page is capped the number is withheld and the card
      // says the site needs attention without pretending to know how much.
      //
      // Zero counts as a real answer here, not an unknown one: this used to require
      // `siteAlerts.length > 0` to say anything at all, so a site that genuinely had no
      // open alerts fell through to the same dash as a site whose count could not be
      // established - "Open alerts: -" on a business with 78 live alerts, on every site,
      // forever. Once the whole open set was read (uncapped and not on the failed list)
      // a zero here is the real, counted answer and gets to say so.
      openAlerts: collectionComplete ? siteAlerts.length : null,
      tone: toneForSite(siteAlerts.length, faulty, known),
      // Named cameras only. A camera the registry cannot name would have to be listed
      // by its identifier, which this app never does.
      cameras: siteCameras
        .map((camera) => ({
          id: readString(camera, 'id', 'cameraId'),
          name: readString(camera, 'name', 'displayName', 'label'),
          health: readCameraHealth(camera),
        }))
        .filter((camera): camera is SiteCamera => camera.id !== null && camera.name !== null),
    });
  }

  const attention = rankAttention(
    [
      ...attentionRows.map(row => grouped ? attentionFromIncident(names, row) : attentionFromAlert(names, row)),
      ...cameras.map((camera) => attentionFromCameraFault(names, camera)),
    ].filter((item): item is AttentionItem => item !== null),
  );

  // A site dropped for having no name is a site the app cannot see, which makes any
  // portfolio-wide statement incomplete in exactly the way a failed fetch does.
  const unavailable = Array.from(
    new Set(sites.length > siteSummaries.length ? [...failed, 'sites'] : failed),
  );

  // An exact portfolio count needs every site and a determinate answer for each.
  // A witnessed fault keeps its danger badge, but does not establish that other
  // sites with incomplete alert or camera data are clear.
  const knownSites = siteSummaries.filter((site) => site.tone !== 'unknown');
  const siteInventoryComplete = !capped.sites && !unavailable.includes('sites');
  const needingAttention =
    siteInventoryComplete && knownSites.length > 0 && knownSites.length === siteSummaries.length
      ? knownSites.filter((site) => site.tone === 'danger' || site.tone === 'warning').length
      : null;

  // `attention` is one capped page of alerts plus whatever this page of cameras revealed,
  // so its length is a floor and never the portfolio's count. Home announced "50 things
  // need your attention" and "50 urgent" - the alerts page limit, exactly - while the
  // server's rollup put the real figure at 78. The rollup is the only source entitled to
  // make a portfolio-wide claim.
  const cameraFaults = attention.filter((item) => item.kind === 'camera-fault').length;
  const cameraFactsComplete = currentCameraStatus && camerasStatusNotReported === 0 && completeCameraInventory;
  const attentionTotal = openAlerts !== null && (grouped ? cameraFactsComplete : !capped.cameras) ? openAlerts + cameraFaults : null;

  // The urgent badge must describe the same population as the summary line, so it comes
  // from the rollup too. The rollup carries byStatus and bySeverity as separate arrays with
  // no cross-tab, so bySeverity counts closed alerts as well - which makes it usable only
  // when the rollup reports no closed alerts at all. Otherwise the count cannot be
  // established and is withheld, rather than guessed high and crying wolf.
  const closedAlerts =
    alertAggregate?.byStatus.find((entry) => entry.status === CLOSED_STATUS)?.count ?? 0;
  const urgentBuckets =
    alertAggregate && closedAlerts === 0
      ? alertAggregate.bySeverity?.filter((entry) => URGENT_SEVERITIES.has(entry.severity))
      : undefined;
  const urgentCount = urgentBuckets
    ? urgentBuckets.reduce((total, entry) => total + entry.count, 0)
    : null;

  // Every site the tenant has, not just the ones that survived the name filter. Counting
  // the survivors let a 6-site tenant read "All 4 sites look normal." - a confident claim
  // about a portfolio the app could not fully see - and put "Sites 4" on the business
  // page beside it. A capped site page is not a count either, so it is null rather than
  // the size of page one.
  const siteCount = !capped.sites && sites.length > 0 ? sites.length : null;

  return {
    ...(input.incidentWindow === undefined ? {} : { incidentWindow: input.incidentWindow }),
    summaryForLanguage: (t, locale) => input.incidentsToday === undefined
      ? summariseAttention(attention, siteCount, unavailable, attentionTotal, t, locale)
      : input.incidentsToday === null
        ? t(input.incidentCountState === 'incomplete' ? 'incidentIncomplete' : 'incidentLoadFailure')
        : input.incidentsToday === 0 ? t('noIncidentsToday') : t('incidentSummary', { count: input.incidentsToday, number: new Intl.NumberFormat(locale).format(input.incidentsToday) }),
    summary: input.incidentsToday === undefined
      ? summariseAttention(attention, siteCount, unavailable, attentionTotal)
      : input.incidentsToday === null
        ? input.incidentCountState === 'incomplete' ? 'Today’s incident count is incomplete' : 'We couldn’t load today’s incident count'
        : input.incidentsToday === 0 ? 'No incidents today' : `${input.incidentsToday} incidents today.`,
    ...(input.incidentCountState === undefined ? {} : { incidentCountState: input.incidentCountState, incidentCountRetryable: input.incidentCountRetryable ?? false }),
    ...(input.incidentsToday === undefined ? {} : { incidentsToday: input.incidentsToday }),
    ...(input.incidentsToday === undefined ? {} : { openIncidentsToday: input.openIncidentsToday ?? null }),
    attention,
    urgentCount: grouped ? collectionComplete ? attention.filter(item => item.kind !== 'camera-fault' && item.severityRank <= 1).length : null : input.incidentsToday === undefined ? urgentCount : null,
    ...(grouped ? { activeIncidentTotal: input.activeIncidentTotal ?? null } : {}),
    camerasOnline,
    camerasKnownOnline,
    camerasStatusNotReported,
    camerasTotal,
    camerasPartial: capped.cameras,
    openAlerts,
    sitesNeedingAttention: needingAttention,
    siteCount,
    sites: siteSummaries,
    unavailable,
  };
}


export type SiteCameraFacts = Pick<SiteSummary, 'cameras' | 'camerasTotal' | 'camerasOnline' | 'camerasKnownOnline' | 'camerasStatusNotReported'>;

export function hasCompleteCameraInventory(meta: Record<string, unknown>, count: number): boolean {
  return meta.completeness === 'complete' && meta.page === 1 &&
    Number.isSafeInteger(meta.limit) && Number(meta.limit) >= 1 &&
    Number.isSafeInteger(meta.total) && meta.total === count && Number(meta.total) <= Number(meta.limit);
}

export function projectScopedSiteCameraFacts(siteId: string, cameras: unknown[], meta: Record<string, unknown>): SiteCameraFacts | null {
  if (cameras.some(camera => readString(camera, 'siteId') !== siteId || !readString(camera, 'id', 'cameraId'))) return null;
  const complete = hasCompleteCameraInventory(meta, cameras.length);
  const summary = projectHome({
    names: { camera: new Map(), site: new Map(), zone: new Map() },
    sites: [{ id: siteId, name: siteId }], cameras, alerts: [], alertAggregate: null,
    failed: meta.liveStatusUnavailable ? ['camera status'] : [],
    capped: { sites: false, cameras: !complete, alerts: false },
    cameraInventoryComplete: complete, cameraInventoryTotal: complete ? cameras.length : null,
  }).sites[0];
  const { cameras: rows, camerasTotal, camerasOnline, camerasKnownOnline, camerasStatusNotReported } = summary;
  return { cameras: rows, camerasTotal, camerasOnline, camerasKnownOnline, camerasStatusNotReported };
}

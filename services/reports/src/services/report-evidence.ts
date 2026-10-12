import type {
  ReportEvidenceBundle,
  ReportEvidenceClaim,
  ReportEvidenceSource,
  ReportTemplateData,
} from './report-contract';
import type { ReportOperatorFacts } from './report-metrics';
import type { ReportIncidentFactsWithSnapshot } from './report-incident-facts';
import type { SiteReportFacts } from './report-site-facts';

type ReportWithOperatorFacts = ReportTemplateData & { operatorFacts?: ReportOperatorFacts; incidentFacts?: ReportIncidentFactsWithSnapshot; siteFacts?: SiteReportFacts };

const SCHEMA_VERSION = 'veyviz.reportEvidence.v1' as const;

type EvidenceContext = {
  tenantId: string;
  site: string;
  generatedAt: string;
  from?: string;
  to?: string;
};

type EvidenceSeed = Omit<ReportEvidenceSource, 'generatedAt' | 'tenantId' | 'site' | 'window'>;
type ClaimSeed = Omit<ReportEvidenceClaim, 'status'>;

export function buildReportEvidence(
  report: ReportWithOperatorFacts,
  context: EvidenceContext,
): ReportEvidenceBundle {
  const sourceContext = {
    generatedAt: context.generatedAt,
    tenantId: context.tenantId,
    site: context.site,
    ...(context.from || context.to
      ? { window: { from: context.from ?? '', to: context.to ?? '' } }
      : {}),
  };
  const sources = [
    source(
      {
        id: 'E-001',
        label: 'Camera health snapshot',
        kind: 'aggregate',
        fields: ['cameraId', 'status', 'updatedAt'],
        recordCount: report.kpis.cameraTotal ?? report.analytics.offlineCameras?.length ?? 0,
        queryRef: 'reports.liveState.cameraHealth',
      },
      sourceContext,
    ),
    source(
      {
        id: 'E-002',
        label: 'Grouped incident aggregate',
        kind: 'aggregate',
        fields: ['revision', 'sourceEventId', 'incidentId', 'occurredAt', 'category', 'type'],
        recordCount: report.alerts.total,
        queryRef: 'alerts.incidents.changes.page.v2',
      },
      sourceContext,
    ),
    source(
      {
        id: 'E-003',
        label: 'Analytics owner reporting-day crossings',
        kind: 'aggregate',
        fields: ['boundarySetId', 'businessDayTotals.entries', 'businessDayTotals.exits'],
        recordCount:
          report.operatorFacts?.status === 'available' ? report.operatorFacts.boundaries.length : 0,
        queryRef: 'analytics.operator_facts.current',
      },
      sourceContext,
    ),
    source(
      {
        id: 'E-004',
        label: 'Analytics owner people-count facts',
        kind: 'aggregate',
        fields: ['areas', 'latestActivity', 'mallOccupancyEstimate', 'reportingTime'],
        recordCount:
          report.operatorFacts?.status === 'available'
            ? report.operatorFacts.areas.length + report.operatorFacts.boundaries.length
            : 0,
        queryRef: 'analytics.operator_facts.current',
      },
      sourceContext,
    ),
    source(
      {
        id: 'E-005',
        label: 'Report summary facts',
        kind: 'llm-summary',
        fields: ['summary.text', 'kpis', 'alerts', 'anomalies'],
        recordCount: report.summary.text.trim() ? 1 : 0,
        queryRef: 'reports.summary.facts',
      },
      sourceContext,
    ),
  ];

  const scope = report.siteFacts?.scope;
  const scoped = scope?.tenantId === context.tenantId && scope.siteId === context.site;
  const health = report.siteFacts?.sources.systemHealth;
  const incident = report.incidentFacts;
  const incidentScope = incident?.reportSnapshot?.scope;
  const from = Date.parse(context.from ?? report.meta.dateFrom ?? '');
  const to = Date.parse(context.to ?? report.meta.dateTo ?? report.meta.generatedAt);
  const incidentValid = incident?.tenantId === context.tenantId && incidentScope?.tenantId === context.tenantId &&
    incidentScope.siteId === context.site && incidentScope.from === from && incidentScope.to === to &&
    incident.from === from && incident.to === to &&
    Number.isSafeInteger(incident.total) && incident.total >= 0 && incident.total === report.alerts.total &&
    incident.metric === 'grouped_incidents' && incident.timeBasis === 'detection_event_time';
  const owner = report.operatorFacts;
  const boundary = owner?.boundaries[0];
  const ownerValid = owner?.status === 'available' && owner.siteId === context.site;
  const factValid = (fact: unknown) => {
    const value = fact as {status?: string; value?: number; observedAt?: string} | undefined;
    return value?.status === 'available' && Number.isFinite(value.value) && value.value! >= 0 &&
      Boolean(value.observedAt && Number.isFinite(Date.parse(value.observedAt)));
  };
  const statusBySource: Record<string, ReportEvidenceClaim['status']> = {
    'E-001': scoped && health && /captured at \d{4}-\d{2}-\d{2}T/.test(health.timeBasis) && health.status !== 'unavailable' ? health.status === 'partial' ? 'partial' : 'supported' : 'unavailable',
    'E-002': incidentValid ? incident!.completeness === 'complete' ? 'supported' : 'partial' : 'unavailable',
    'E-003': ownerValid && factValid(boundary?.dayEntries) ? 'supported' : 'unavailable',
    'E-004': ownerValid && factValid(boundary?.mallEstimate) ? 'supported' : 'unavailable',
    'E-005': report.summary.text.trim() ? 'supported' : 'unavailable',
  };

  const claims = [
    claim(
      {
        id: 'C-001',
        text: cameraHealthClaim(report, statusBySource['E-001']),
        type: 'metric',
        evidenceIds: ['E-001'],
      },
      sources,
    ),
    claim(
      {
        id: 'C-002',
        text: `${report.alerts.total} incident${report.alerts.total === 1 ? ' was' : 's were'} recorded in the selected window.`,
        type: 'metric',
        evidenceIds: ['E-002'],
      },
      sources,
    ),
    claim(
      {
        id: 'C-003',
        text: crossingClaim(report),
        type: 'metric',
        evidenceIds: ['E-003'],
      },
      sources,
    ),
    claim(
      {
        id: 'C-004',
        text: occupancyClaim(report),
        type: 'metric',
        evidenceIds: ['E-004'],
      },
      sources,
    ),
    claim(
      {
        id: 'C-005',
        text: 'Executive summary is generated from the report fact set.',
        type: 'narrative',
        evidenceIds: ['E-001', 'E-002', 'E-003', 'E-004', 'E-005'],
      },
      sources,
    ),
  ];
  for (const item of claims) {
    const statuses = item.evidenceIds.map(id => statusBySource[id] ?? 'unavailable');
    item.status = statuses.some(status => status === 'unavailable') ? 'unavailable' :
      statuses.some(status => status === 'partial') ? 'partial' : 'supported';
  }

  const coverage = {
    supported: claims.filter((item) => item.status === 'supported').length,
    partial: claims.filter((item) => item.status === 'partial').length,
    unavailable: claims.filter((item) => item.status === 'unavailable').length,
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    sources,
    claims,
    coverage,
    warnings: validateReportEvidence(sources, claims),
  };
}

export function validateReportEvidence(
  sources: ReportEvidenceSource[],
  claims: ReportEvidenceClaim[],
) {
  const sourceIds = new Set(sources.map((item) => item.id));
  const warnings: string[] = [];

  for (const claim of claims) {
    if (claim.status === 'unavailable') {
      warnings.push(`${claim.id} has no usable evidence source.`);
    }
    for (const evidenceId of claim.evidenceIds) {
      if (!sourceIds.has(evidenceId)) {
        warnings.push(`${claim.id} references missing evidence source ${evidenceId}.`);
      }
    }
  }

  return warnings;
}

function source(seed: EvidenceSeed, context: Omit<ReportEvidenceSource, keyof EvidenceSeed>) {
  return {
    ...seed,
    ...context,
    fields: [...seed.fields],
  };
}

function claim(seed: ClaimSeed, sources: ReportEvidenceSource[]): ReportEvidenceClaim {
  const sourceById = new Map(sources.map((item) => [item.id, item]));
  const present = seed.evidenceIds
    .map((id) => sourceById.get(id))
    .filter((item): item is ReportEvidenceSource => Boolean(item));
  const hasUsableRecord = present.some((item) => (item.recordCount ?? 0) > 0);
  const status = present.length === 0 ? 'unavailable' : hasUsableRecord ? 'supported' : 'partial';

  return {
    ...seed,
    evidenceIds: [...seed.evidenceIds],
    status,
  };
}

function cameraHealthClaim(report: ReportTemplateData, status: ReportEvidenceClaim['status']) {
  if (status === 'unavailable' || report.kpis.cameraTotal === undefined || report.kpis.cameraOffline === undefined) {
    return 'Checked camera status is unavailable; no offline camera count is established. Historical uptime is unavailable.';
  }
  const total = report.kpis.cameraTotal ?? 0;
  const offline = report.kpis.cameraOffline ?? 0;
  const health = (report as ReportWithOperatorFacts).siteFacts?.sources.systemHealth;
  return `${offline} of ${total} configured cameras were confirmed offline. ${health?.timeBasis ?? 'Camera capture time is unavailable; historical uptime is unavailable.'}`;
}

function crossingClaim(report: ReportWithOperatorFacts) {
  const boundary = report.operatorFacts?.boundaries[0];
  if (boundary?.dayEntries.status === 'available' && boundary.dayEntries.value !== null) {
    return `${boundary.dayEntries.value} reporting-day entr${boundary.dayEntries.value === 1 ? 'y was' : 'ies were'} recorded by the analytics owner.`;
  }
  return 'Reporting-day entry totals were unavailable from the analytics owner.';
}

function occupancyClaim(report: ReportWithOperatorFacts) {
  const estimate = report.operatorFacts?.boundaries[0]?.mallEstimate;
  if (estimate?.status === 'available' && estimate.value !== null) {
    return `The site people estimate was ${estimate.value}, calculated from the opening balance plus entries minus exits.`;
  }
  return 'The site people estimate was unavailable from the analytics owner.';
}

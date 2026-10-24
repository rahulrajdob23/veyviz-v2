import { NotFoundException } from '@nestjs/common';
import { reportArtifactReadAccessScopeSchema, reportArtifactMetadataSchema } from '@veyviz/contracts/dist/report-artifact-access';
import type { ReportRunEntity } from '../models/report-run.model';
import { reportArtifactSchema } from './report-artifact';

/** Saved authority is an owner freeze, never a supplied site or a current camera inventory. */
export function authorizeReportArtifact(row: ReportRunEntity, tenantId: string, allowedCameraIds: string[]) {
  try {
    if (row.tenantId !== tenantId) throw new Error();
    const scope = JSON.parse(row.scope);
    if (!Number.isSafeInteger(scope.windowMs) || scope.windowMs <= 0 ||
      (scope.mode !== undefined && scope.mode !== 'relative')) throw new Error();
    const template = row.snapshot.template as any;
    const facts = template.siteFacts?.scope;
    const context = template.meta?.runContext;
    if (!facts || facts.tenantId !== tenantId || facts.siteId !== scope.site ||
      context?.tenantId !== tenantId || context?.reportRunId !== row.reportRunId ||
      (context.site !== undefined && context.site !== scope.site) ||
      Date.parse(template.meta.dateFrom) !== facts.from || Date.parse(template.meta.dateTo) !== facts.to ||
      Date.parse(context.from) !== facts.from || Date.parse(context.to) !== facts.to ||
      !Number.isSafeInteger(facts.from) || !Number.isSafeInteger(facts.to) || facts.to <= facts.from ||
      facts.to - facts.from !== scope.windowMs ||
      (scope.mode !== 'relative' && (scope.from !== facts.from || scope.to !== facts.to))) throw new Error();
    // Older trusted freezes already record the successful Topology scope and canonical site-facts scope.
    // Failed/legacy copy-only freezes cannot acquire authority retroactively.
    if (template.sourceAvailability?.scope !== 'available') throw new Error();
    const authority = reportArtifactReadAccessScopeSchema.parse(row.snapshot.accessScope === undefined ? {
      basis: 'topology_owner_v1', tenantId, siteId: facts.siteId, cameraIds: facts.cameraIds,
    } : row.snapshot.accessScope);
    if (scope.site === 'all' && (authority.basis !== 'topology_tenant_owner_v1' ||
      !Array.isArray(facts.siteIds) || JSON.stringify([...authority.siteIds].sort()) !== JSON.stringify([...facts.siteIds].sort()))) throw new Error();
    if (authority.tenantId !== tenantId || authority.siteId !== scope.site ||
      JSON.stringify([...authority.cameraIds].sort()) !== JSON.stringify([...facts.cameraIds].sort())) throw new Error();
    const incidents = template.incidentFacts?.reportSnapshot?.scope;
    if (!incidents || incidents.tenantId !== tenantId || incidents.siteId !== authority.siteId ||
      incidents.from !== facts.from || incidents.to !== facts.to ||
      !authority.cameraIds.every(camera => incidents.cameraIds.includes(camera))) throw new Error();
    const allowed = new Set(allowedCameraIds);
    if (!authority.cameraIds.every(camera => allowed.has(camera))) throw new Error();
    return authority;
  } catch { throw new NotFoundException('Report artifact is unavailable'); }
}

export function reportArtifactMetadata(row: ReportRunEntity, authority?: ReturnType<typeof authorizeReportArtifact>) {
  const artifact = reportArtifactSchema.parse(row.artifact);
  const siteName = (row.snapshot.template as {meta?: {siteName?: unknown}}).meta?.siteName;
  return reportArtifactMetadataSchema.parse({
    reportId: row.reportRunId, filename: artifact.filename, contentType: artifact.contentType,
    version: artifact.sha256, sizeBytes: artifact.sizeBytes, generatedAt: artifact.createdAt,
    ...(authority ? {siteId: authority.siteId,
      ...(typeof siteName === 'string' && siteName.trim() && siteName.length <= 256 ? {siteName} : {})} : {}),
  });
}

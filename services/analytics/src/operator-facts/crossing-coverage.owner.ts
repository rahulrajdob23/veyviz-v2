import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import type { CrossingRange, CrossingWriterAccess } from '../operator-first/exact-crossing-ledger';
import type { CrossingEvidence } from './fact-query-core';
import { CROSSING_PROGRESS_VERSION, MongoCrossingProgressStore } from './crossing-progress.store';

type Request = CrossingRange & { siteId: string; timePolicyVersion: number };

/** Topology supplies the approved site set; Analytics verifies each member's live source progress. */
export class CrossingCoverageOwner {
  constructor(
    private readonly config: ExactCrossingAdapterConfig,
    private readonly progress: Pick<MongoCrossingProgressStore, 'latest' | 'read' | 'times'> &
      Partial<Pick<MongoCrossingProgressStore, 'forRead' | 'contiguousThrough'>>,
  ) {}

  forRead(): CrossingCoverageOwner {
    return new CrossingCoverageOwner(this.config, this.progress.forRead?.() ?? this.progress);
  }

  private accesses(request: Request): CrossingWriterAccess[] | null {
    if (this.config.contractVersion !== 2 || !request.assignments.length ||
      request.assignments.length > this.config.limits.maxAssignments ||
      new Set(request.assignments.map((item) => JSON.stringify(item))).size !== request.assignments.length)
      return null;
    const accesses: CrossingWriterAccess[] = [];
    for (const pair of request.assignments) {
      const assignment = this.config.assignments.find((item) =>
        item.tenantId === request.tenantId &&
        item.canonicalCameraId === pair.cameraId && item.boundaryId === pair.boundaryId,
      );
      if (!assignment) return null;
      accesses.push({
        tenantId: assignment.tenantId,
        publisherId: assignment.publisherId,
        activeProducerGeneration: assignment.publisherGeneration,
        cameraId: assignment.canonicalCameraId,
        boundaryId: assignment.boundaryId,
        allowedContractVersions: assignment.allowedContractVersions,
      });
    }
    return accesses;
  }

  async latest(request: Request): Promise<string | null> {
    const accesses = this.accesses(request);
    if (!accesses) return null;
    const cutoffs = await Promise.all(accesses.map((access) => this.progress.latest(access, request.siteId)));
    const complete = cutoffs.filter((cutoff): cutoff is string => cutoff !== null);
    if (complete.length !== accesses.length) return null;
    return complete.reduce((minimum, cutoff) => cutoff < minimum ? cutoff : minimum);
  }

  async read(request: Request): Promise<CrossingEvidence | null> {
    const accesses = this.accesses(request);
    if (!accesses) return null;
    const receipts = await Promise.all(accesses.map((access) => this.progress.read(access, request, request.siteId)));
    if (receipts.some((receipt) => !receipt || receipt.completeThrough < request.toExclusive))
      return null;
    return {
      range: { tenantId: request.tenantId, assignments: request.assignments.map((item) => ({ ...item })),
        fromInclusive: request.fromInclusive, toExclusive: request.toExclusive },
      siteId: request.siteId,
      timePolicyVersion: request.timePolicyVersion,
      observedAt: request.toExclusive,
      completeThrough: request.toExclusive,
      quality: 'good',
      methodVersion: CROSSING_PROGRESS_VERSION,
    };
  }

  async times(request: Request): Promise<string[] | null> {
    const accesses = this.accesses(request);
    if (!accesses) return null;
    const points = await Promise.all(accesses.map((access) =>
      this.progress.times(access, request.siteId, request)));
    return [...new Set(points.flat())].sort();
  }

  async contiguousThrough(request: Request): Promise<string | null> {
    const accesses = this.accesses(request);
    if (!accesses || !this.progress.contiguousThrough) return null;
    const cutoffs = await Promise.all(accesses.map(access =>
      this.progress.contiguousThrough!(access, request.siteId, request)));
    if (cutoffs.some(cutoff => cutoff === null)) return null;
    const through = (cutoffs as string[]).reduce((minimum, cutoff) => cutoff < minimum ? cutoff : minimum);
    if (through <= request.fromInclusive || through > request.toExclusive) return null;
    // Equal cutoffs already carry each source's proof for this exact common interval.
    if (cutoffs.every(cutoff => cutoff === through)) return through;
    // The common interval still needs each source's actual range totals and receipts.
    return await this.read({ ...request, toExclusive: through }) ? through : null;
  }
}

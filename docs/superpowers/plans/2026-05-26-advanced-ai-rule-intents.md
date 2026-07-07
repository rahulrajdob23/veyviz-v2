# Advanced AI Rule Intents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fully implement Queue Zone, Dwell Zone, Restricted Zone, and LPR Gate as first-class Drawing AI rule intents with sidecar criteria, schedules/thresholds, AI readiness/event contracts, downstream handling, tests, and live UI proof.

**Architecture:** Keep camera calibration as versioned geometry plus minimal AI measurement semantics. Store thresholds, schedules, severities, contribution flags, and LPR gate policy in strict immutable `aiRuleCriteria` revisions keyed to calibration version and rule geometry. AI emits correlated measurements; Hub validates correlation, applies criteria, and updates Operations Ledger, alerts, reports, audit, analytics, and LNPR surfaces.

**Tech Stack:** TypeScript, Zod, NestJS, Mongoose, Next.js App Router, React, Jest, Playwright, existing service-client and topology calibration contracts.

---

## File Structure

### Shared Contracts

- Modify: `libs/shared/src/domain/camera-calibration.ts`
- Create: `libs/shared/src/domain/ai-rule-criteria.ts`
- Create: `libs/shared/src/domain/ai-rule-measurements.ts`
- Modify: `libs/shared/src/index.ts`
- Test through: `apps/web/lib/calibration/advanced-ai-rule-contract.spec.ts`

### Documentation

- Modify: `docs/camera-calibration-api-contract.md`
- Modify: `docs/ai-service-redis-contract.md`
- Modify: `docs/ai-service-occupancy-redis-contract.md`
- Modify: `docs/ai-service-lnpr-redis-contract.md`
- Modify: `docs/camera-calibration-operator-runbook.md`

### Topology Service

- Create: `services/topology/src/models/ai-rule-criteria.model.ts`
- Create: `services/topology/src/services/ai-rule-criteria.service.ts`
- Create: `services/topology/src/services/ai-rule-criteria.service.spec.ts`
- Modify: `services/topology/src/modules/shared-domain-imports.ts`
- Modify: `services/topology/src/modules/topology.module.ts`
- Modify: `services/topology/src/domains/topology/topology.controller.ts`
- Modify: `services/topology/src/domains/topology/topology.service.ts`
- Modify: `services/topology/src/services/camera-calibrations.service.ts`
- Modify: `services/topology/src/services/camera-calibrations.service.spec.ts`
- Modify: `services/topology/src/services/camera-calibration-readiness.service.ts`
- Modify: `services/topology/src/services/camera-calibration-readiness.service.spec.ts`
- Modify: `services/topology/src/models/camera-calibration-readiness.model.ts`
- Modify: `services/topology/src/services/topology-sync.utils.ts`
- Modify: `services/topology/src/services/camera-calibration-acceptance.service.spec.ts`
- Modify: `services/topology/src/services/cameras.service.ts`
- Modify: `services/topology/src/services/cameras.service.spec.ts`

### API Gateway

- Create: `services/api-gateway/src/api/topology/ai-rule-criteria.controller.ts`
- Create: `services/api-gateway/src/api/topology/ai-rule-criteria.service.ts`
- Create: `services/api-gateway/src/api/topology/ai-rule-criteria.service.spec.ts`
- Modify: `services/api-gateway/src/api-domain.module.ts`
- Modify: `services/api-gateway/src/api/topology/camera-calibration-readiness.controller.ts`
- Modify: `services/api-gateway/src/api/topology/camera-calibration-readiness.service.ts`
- Modify: `services/api-gateway/src/api/topology/camera-calibration-readiness.service.spec.ts`
- Modify: `services/api-gateway/src/dto/lpr.dto.ts`
- Modify: `services/api-gateway/src/api/lpr/lpr.controller.spec.ts`
- Modify: `services/api-gateway/src/auth/oidc.guard.spec.ts`
- Modify: `libs/shared/src/domain/capability-pack-catalog.ts`
- Modify: `apps/web/lib/service-clients.ts`
- Modify: `apps/web/lib/service-clients.spec.ts`

### Analytics Service

- Create: `services/analytics/src/models/ai-rule-criteria.model.ts`
- Create: `services/analytics/src/services/ai-rule-schedule.ts`
- Create: `services/analytics/src/services/ai-rule-schedule.spec.ts`
- Modify: `services/analytics/src/modules/shared-domain-imports.ts`
- Modify: `services/analytics/src/models/operations-observation.model.ts`
- Modify: `services/analytics/src/models/operations-ledger-event.model.ts`
- Modify: `services/analytics/src/models/lnpr-event.model.ts`
- Modify: `services/analytics/src/models/lpr-visit-session.model.ts`
- Modify: `services/analytics/src/services/analytics.service.ts`
- Modify: `services/analytics/src/services/analytics.service.spec.ts`
- Modify: `services/analytics/src/services/operations-ledger.service.ts`
- Modify: `services/analytics/src/services/operations-ledger.service.spec.ts`
- Modify: `services/analytics/src/services/operations-ledger-rule-engine.ts`
- Modify: `services/analytics/src/services/operations-ledger-rule-engine.spec.ts`

### Web App

- Modify: `apps/web/lib/calibration/camera-calibration-mapper.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-mapper.spec.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-client.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-readiness.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-readiness.spec.ts`
- Create: `apps/web/lib/calibration/ai-rule-criteria-client.ts`
- Create: `apps/web/lib/calibration/ai-rule-criteria-client.spec.ts`
- Modify: `apps/web/lib/pwa/polygons.ts`
- Modify: `apps/web/app/web-api/polygons/route.spec.ts`
- Modify: `apps/web/components/drawing/VideoCanvasOverlay.tsx`
- Modify: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`
- Modify: `apps/web/app/[locale]/lnpr/page.tsx`
- Modify: `apps/web/tests/e2e/lnpr.spec.ts`
- Modify: `apps/web/components/operations-ledger/operations-ledger-workspace.tsx`

---

### Task 1: Shared Advanced Rule Contracts

**Files:**

- Modify: `libs/shared/src/domain/camera-calibration.ts`
- Create: `libs/shared/src/domain/ai-rule-criteria.ts`
- Create: `libs/shared/src/domain/ai-rule-measurements.ts`
- Modify: `libs/shared/src/index.ts`
- Create: `apps/web/lib/calibration/advanced-ai-rule-contract.spec.ts`

- [ ] **Step 1: Write failing contract tests**

Create `apps/web/lib/calibration/advanced-ai-rule-contract.spec.ts` with tests that import shared schemas and prove the intended contract:

```ts
import {
  AiRuleCriteriaSchema,
  AiRuleMeasurementEventSchema,
  CameraCalibrationDraftInputSchema,
} from '@veyviz/shared';

describe('advanced AI rule contracts', () => {
  it('accepts advanced calibration intents as geometry-only measurement semantics', () => {
    const draft = {
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1280,
        height: 720,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [
        {
          id: 'cal_line_lpr_gate_1',
          name: 'gate_lpr_1',
          enabled: true,
          lineType: 'lpr_gate',
          enterFrom: 'bottom',
          points: [
            { x: 0.1, y: 0.4 },
            { x: 0.8, y: 0.4 },
          ],
          rule: {
            ruleId: 'rule_lpr_gate_1',
            intent: 'lpr_gate',
            objectClass: 'vehicle',
            gateDirection: 'entry',
          },
        },
      ],
      perimeterPolygons: [
        {
          id: 'cal_poly_queue_1',
          name: 'zone_queue_1',
          enabled: true,
          areaType: 'queue',
          isStall: false,
          isCommonArea: true,
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
          ],
          rule: {
            ruleId: 'rule_queue_1',
            intent: 'queue_zone',
            objectClass: 'person',
            countBehavior: 'count_latest',
          },
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
    };

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
  });

  it('rejects policy fields in calibration geometry', () => {
    const rule = {
      ruleId: 'rule_queue_1',
      intent: 'queue_zone',
      objectClass: 'person',
      countBehavior: 'count_latest',
      queueDepthThreshold: 10,
    };

    const parsed = CameraCalibrationDraftInputSchema.safeParse({
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1280,
        height: 720,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [],
      perimeterPolygons: [
        {
          id: 'cal_poly_queue_1',
          enabled: true,
          areaType: 'queue',
          isStall: false,
          isCommonArea: true,
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
          ],
          rule,
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
    });

    expect(parsed.success).toBe(false);
  });

  it('accepts strict sidecar queue criteria and correlated queue measurement', () => {
    expect(
      AiRuleCriteriaSchema.safeParse({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'cam-reg-1',
        cameraId: 'cam-1',
        calibrationVersion: 12,
        geometryId: 'cal_poly_queue_1',
        ruleId: 'rule_queue_1',
        criteriaRevisionId: 'crit-queue-1',
        criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        active: true,
        enabled: true,
        intent: 'queue_zone',
        severity: 'medium',
        queueDepthThreshold: 10,
        countBehavior: 'count_latest',
        schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      }).success,
    ).toBe(true);

    expect(
      AiRuleMeasurementEventSchema.safeParse({
        kind: 'queue_data',
        tenantId: 'tenant-1',
        siteId: 'site-1',
        cameraId: 'cam-1',
        registryId: 'cam-reg-1',
        calibrationVersion: 12,
        topologyCursor: 'topo-abc',
        ruleId: 'rule_queue_1',
        geometryId: 'cal_poly_queue_1',
        intent: 'queue_zone',
        criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        eventId: 'evt-queue-1',
        occurredAt: '2026-05-26T10:00:00.000Z',
        sourceStreamName: 'analytics:queue',
        sourceMessageId: '1-0',
        queueDepth: 11,
        occupancy: 13,
        subjectCount: 11,
        objectClass: 'person',
      }).success,
    ).toBe(true);
  });
});
```

- [ ] **Step 2: Run the contract test and verify RED**

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/advanced-ai-rule-contract.spec.ts
```

Expected: fails because `AiRuleCriteriaSchema` and `AiRuleMeasurementEventSchema` do not exist and advanced intents are rejected.

- [ ] **Step 3: Extend camera calibration schemas**

In `libs/shared/src/domain/camera-calibration.ts`, add advanced intents:

```ts
export const CameraCalibrationRuleIntentSchema = z.enum([
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'ignore_region',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);
```

Add intent-specific metadata:

```ts
export const CameraCalibrationLprGateRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    intent: z.literal('lpr_gate'),
    objectClass: z.literal('vehicle').default('vehicle'),
    gateDirection: z.enum(['entry', 'exit', 'bidirectional']).default('bidirectional'),
  })
  .strict();

export const CameraCalibrationQueueZoneRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    intent: z.literal('queue_zone'),
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
    countBehavior: z.literal('count_latest').default('count_latest'),
  })
  .strict();
```

Add equivalent strict metadata for `dwell_zone` and `restricted_zone`. Extend the discriminated union and geometry schemas so `lpr_gate` is line-only and queue/dwell/restricted are polygon-only.

- [ ] **Step 4: Add criteria and measurement schemas**

Create `libs/shared/src/domain/ai-rule-criteria.ts` with strict Zod schemas for:

- common criteria identity
- `AiRuleScheduleSchema`
- `AiRuleQueueCriteriaSchema`
- `AiRuleDwellCriteriaSchema`
- `AiRuleRestrictedCriteriaSchema`
- `AiRuleLprGateCriteriaSchema`
- `AiRuleCriteriaSchema`

Create `libs/shared/src/domain/ai-rule-measurements.ts` with:

- common correlation schema
- `AiRuleQueueMeasurementSchema`
- `AiRuleDwellMeasurementSchema`
- `AiRuleRestrictedPresenceMeasurementSchema`
- `AiRuleLprGateMeasurementSchema`
- `AiRuleMeasurementEventSchema`

Export all inferred types.

- [ ] **Step 5: Export shared modules and run GREEN**

Modify `libs/shared/src/index.ts`:

```ts
export * from './domain/ai-rule-criteria';
export * from './domain/ai-rule-measurements';
```

Run:

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/advanced-ai-rule-contract.spec.ts
pnpm --filter @veyviz/shared run build
```

Expected: contract test and shared build pass.

- [ ] **Step 6: Commit**

```powershell
git add libs/shared/src apps/web/lib/calibration/advanced-ai-rule-contract.spec.ts
git commit -m "feat: add advanced AI rule contracts"
```

---

### Task 2: Documentation Contracts

**Files:**

- Modify: `docs/camera-calibration-api-contract.md`
- Modify: `docs/ai-service-redis-contract.md`
- Modify: `docs/ai-service-occupancy-redis-contract.md`
- Modify: `docs/ai-service-lnpr-redis-contract.md`
- Modify: `docs/camera-calibration-operator-runbook.md`

- [ ] **Step 1: Add calibration contract section**

Document that calibration carries only geometry and measurement semantics. Include this example:

```json
{
  "id": "cal_poly_queue_1",
  "areaType": "queue",
  "points": [{ "x": 0.1, "y": 0.1 }],
  "rule": {
    "ruleId": "rule_queue_1",
    "intent": "queue_zone",
    "objectClass": "person",
    "countBehavior": "count_latest"
  }
}
```

State that thresholds, schedules, severities, webhooks, signed URLs, and credentials are forbidden in calibration.

- [ ] **Step 2: Add AI measurement contracts**

In `docs/ai-service-redis-contract.md`, add canonical queue/dwell/restricted measurement examples using camelCase Hub fields. Use `subjectCount`, not `trackCount`.

- [ ] **Step 3: Add LNPR gate correlation contract**

In `docs/ai-service-lnpr-redis-contract.md`, document `lpr_gate_data` correlation:

```json
{
  "kind": "lpr_gate_data",
  "tenantId": "tenant-1",
  "siteId": "site-1",
  "cameraId": "cam-1",
  "registryId": "cam-reg-1",
  "calibrationVersion": 12,
  "topologyCursor": "topo-abc",
  "ruleId": "rule_lpr_gate_1",
  "geometryId": "cal_line_lpr_gate_1",
  "intent": "lpr_gate",
  "criteriaHash": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "eventId": "evt-lpr-1",
  "occurredAt": "2026-05-26T10:00:00.000Z",
  "sourceStreamName": "analytics:lnpr",
  "sourceMessageId": "1-0",
  "plateText": "DL10CV8821",
  "confidence": 0.96,
  "direction": "inbound",
  "objectClass": "vehicle"
}
```

- [ ] **Step 4: Add operator runbook notes**

Document publish gating, sidecar criteria revisioning, readiness semantics, and the fact that Baggage Watch remains deferred.

- [ ] **Step 5: Run documentation checks**

Run:

```powershell
pnpm exec prettier --check docs/camera-calibration-api-contract.md docs/ai-service-redis-contract.md docs/ai-service-occupancy-redis-contract.md docs/ai-service-lnpr-redis-contract.md docs/camera-calibration-operator-runbook.md
git diff --check
```

- [ ] **Step 6: Commit**

```powershell
git add docs/camera-calibration-api-contract.md docs/ai-service-redis-contract.md docs/ai-service-occupancy-redis-contract.md docs/ai-service-lnpr-redis-contract.md docs/camera-calibration-operator-runbook.md
git commit -m "docs: specify advanced AI rule event contracts"
```

---

### Task 3: Topology Criteria Sidecar

**Files:**

- Create: `services/topology/src/models/ai-rule-criteria.model.ts`
- Create: `services/topology/src/services/ai-rule-criteria.service.ts`
- Create: `services/topology/src/services/ai-rule-criteria.service.spec.ts`
- Modify: `services/topology/src/modules/shared-domain-imports.ts`
- Modify: `services/topology/src/modules/topology.module.ts`
- Modify: `services/topology/src/domains/topology/topology.controller.ts`
- Modify: `services/topology/src/domains/topology/topology.service.ts`

- [ ] **Step 1: Write failing criteria service tests**

Create `services/topology/src/services/ai-rule-criteria.service.spec.ts` covering:

- creates immutable active queue criteria
- deactivates previous active revision for the same tenant/registry/camera/calibration/rule
- rejects criteria for a rule not present in the published calibration
- rejects URL-like and credential-like fields
- rejects invalid schedules
- rejects LPR automation when camera has `gateControlEnabled=false`

Use a model mock that records `create`, `findOne`, `findOneAndUpdate`, and `updateMany`.

- [ ] **Step 2: Run the test and verify RED**

Run:

```powershell
pnpm --filter @veyviz/topology test -- services/ai-rule-criteria.service.spec.ts
```

Expected: fails because the service and model do not exist.

- [ ] **Step 3: Add topology criteria model**

Create `services/topology/src/models/ai-rule-criteria.model.ts`:

```ts
@Schema({ collection: 'ai_rule_criteria', versionKey: false, timestamps: true })
export class AiRuleCriteriaEntity {
  @Prop({ required: true, index: true }) tenantId!: string;
  @Prop({ required: true, index: true }) siteId!: string;
  @Prop({ required: true, index: true }) registryId!: string;
  @Prop({ required: true, index: true }) cameraId!: string;
  @Prop({ required: true, index: true }) calibrationVersion!: number;
  @Prop({ required: true, index: true }) geometryId!: string;
  @Prop({ required: true, index: true }) ruleId!: string;
  @Prop({ required: true, index: true }) criteriaRevisionId!: string;
  @Prop({ required: true, index: true }) criteriaHash!: string;
  @Prop({ required: true, index: true }) intent!: string;
  @Prop({ required: true, default: true, index: true }) active!: boolean;
  @Prop({ required: true, default: true }) enabled!: boolean;
  @Prop({ type: Object, required: true }) criteria!: Record<string, unknown>;
  @Prop({ required: true }) createdAt!: Date;
  @Prop() createdBy?: string;
  @Prop({ required: true }) updatedAt!: Date;
  @Prop() updatedBy?: string;
}
```

Add indexes:

```ts
AiRuleCriteriaSchema.index(
  { tenantId: 1, registryId: 1, cameraId: 1, calibrationVersion: 1, ruleId: 1, active: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
AiRuleCriteriaSchema.index({ tenantId: 1, criteriaRevisionId: 1 }, { unique: true });
```

- [ ] **Step 4: Register the model**

Add the model to `services/topology/src/modules/shared-domain-imports.ts` and the service to `TopologyModule.providers`.

- [ ] **Step 5: Implement service methods**

Implement:

- `list(tenantId, registryId, calibrationVersion?)`
- `getActiveForCalibration(tenantId, registryId, calibrationVersion)`
- `activateRevision(tenantId, registryId, body, actor)`
- `validateCriteriaForPublishedCalibration(tenantId, registryId, calibrationVersion)`

The service must parse with `AiRuleCriteriaSchema`, canonicalize and hash criteria, reject forbidden keys, verify camera/calibration/rule ownership, and enforce LPR capability rules.

- [ ] **Step 6: Add topology message patterns**

Add `MessagePattern`s:

- `ai-rule-criteria.list`
- `ai-rule-criteria.activate`
- `ai-rule-criteria.active-for-calibration`

Wire them through `TopologyDomainService` with tenant/internal-token checks matching the calibration methods.

- [ ] **Step 7: Run GREEN**

```powershell
pnpm --filter @veyviz/topology test -- services/ai-rule-criteria.service.spec.ts
pnpm --filter @veyviz/topology run build
```

- [ ] **Step 8: Commit**

```powershell
git add services/topology/src
git commit -m "feat: add topology AI rule criteria sidecar"
```

---

### Task 4: API Gateway Criteria Routes

**Files:**

- Create: `services/api-gateway/src/api/topology/ai-rule-criteria.controller.ts`
- Create: `services/api-gateway/src/api/topology/ai-rule-criteria.service.ts`
- Create: `services/api-gateway/src/api/topology/ai-rule-criteria.service.spec.ts`
- Modify: `services/api-gateway/src/api-domain.module.ts`
- Modify: `services/api-gateway/src/auth/oidc.guard.spec.ts`
- Modify: `libs/shared/src/domain/capability-pack-catalog.ts`
- Modify: `apps/web/lib/service-clients.ts`
- Modify: `apps/web/lib/service-clients.spec.ts`

- [ ] **Step 1: Write failing gateway service tests**

Add tests proving:

- `list` sends `{ cmd: 'ai-rule-criteria.list' }` with tenant from principal
- `activate` sends `{ cmd: 'ai-rule-criteria.activate' }` with actor ID
- missing `INTERNAL_SERVICE_TOKEN` throws

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/api-gateway test -- src/api/topology/ai-rule-criteria.service.spec.ts
```

- [ ] **Step 3: Implement service and controller**

Routes:

- `GET /api/topology/cameras/:registryId/ai-rule-criteria`
- `POST /api/topology/cameras/:registryId/ai-rule-criteria`

Permissions:

- read: `topology.polygons.read`
- write: `topology.polygons.write`

Use `ZodValidationPipe(AiRuleCriteriaSchema)` for writes. Tenant ID comes from `@Tenant()`, never from body trust.

- [ ] **Step 4: Register topology bundle**

Add controller and service to `TOPOLOGY_BUNDLE` in `api-domain.module.ts`.

- [ ] **Step 5: Add service-client capability entries**

Add `ai_rule_measurements_ingest` and keep `calibration_readiness` for readiness. Update service-client UI/test labels so operators can issue credentials for AI measurement ingest without granting unrelated rights.

- [ ] **Step 6: Run GREEN**

```powershell
pnpm --filter @veyviz/api-gateway test -- src/api/topology/ai-rule-criteria.service.spec.ts src/auth/oidc.guard.spec.ts
pnpm --filter @veyviz/web test -- lib/service-clients.spec.ts
pnpm --filter @veyviz/api-gateway run build
```

- [ ] **Step 7: Commit**

```powershell
git add services/api-gateway/src libs/shared/src/domain/capability-pack-catalog.ts apps/web/lib/service-clients.ts apps/web/lib/service-clients.spec.ts
git commit -m "feat: expose AI rule criteria gateway routes"
```

---

### Task 5: Calibration Publish Validation And Topology Sync

**Files:**

- Modify: `services/topology/src/services/camera-calibrations.service.ts`
- Modify: `services/topology/src/services/camera-calibrations.service.spec.ts`
- Modify: `services/topology/src/services/topology-sync.utils.ts`
- Modify: `services/topology/src/services/camera-calibration-acceptance.service.spec.ts`
- Modify: `services/topology/src/services/cameras.service.ts`
- Modify: `services/topology/src/services/cameras.service.spec.ts`

- [ ] **Step 1: Write failing publish validation tests**

Extend `camera-calibrations.service.spec.ts` with cases:

- publish rejects `queue_zone` when no active criteria exists
- publish rejects duplicate `ruleId`
- publish rejects `lpr_gate` on camera with `lnprEnabled=false`
- publish rejects `lpr_gate` automation criteria when `gateControlEnabled=false`
- publish accepts advanced draft when all criteria exists

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/topology test -- services/camera-calibrations.service.spec.ts
```

- [ ] **Step 3: Inject criteria service**

Update `CameraCalibrationsService` constructor to accept `AiRuleCriteriaService`. In `assertPublishableDraft`, validate:

- geometry count
- rule metadata present
- unique rule IDs
- advanced rules have valid active criteria for the next published version
- LPR capability checks

- [ ] **Step 4: Preserve topology sync boundary**

Update `topology-sync.utils.ts` tests so `toTopologySyncCameraCalibration` includes advanced geometry rule metadata but does not include `queueDepthThreshold`, `dwellThresholdSeconds`, `severity`, `schedule`, or `criteria`.

- [ ] **Step 5: Harden camera capability rules**

In `CamerasService`, reject `gateControlEnabled=true` when `lnprEnabled=false`. Add spec coverage.

- [ ] **Step 6: Run GREEN**

```powershell
pnpm --filter @veyviz/topology test -- services/camera-calibrations.service.spec.ts services/camera-calibration-acceptance.service.spec.ts services/cameras.service.spec.ts
pnpm --filter @veyviz/topology run build
```

- [ ] **Step 7: Commit**

```powershell
git add services/topology/src
git commit -m "feat: validate advanced calibration publish criteria"
```

---

### Task 6: Per-Rule Readiness

**Files:**

- Modify: `libs/shared/src/domain/camera-calibration.ts`
- Modify: `services/topology/src/models/camera-calibration-readiness.model.ts`
- Modify: `services/topology/src/services/camera-calibration-readiness.service.ts`
- Modify: `services/topology/src/services/camera-calibration-readiness.service.spec.ts`
- Modify: `services/api-gateway/src/api/topology/camera-calibration-readiness.controller.ts`
- Modify: `services/api-gateway/src/api/topology/camera-calibration-readiness.service.ts`
- Modify: `services/api-gateway/src/api/topology/camera-calibration-readiness.service.spec.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-readiness.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-readiness.spec.ts`

- [ ] **Step 1: Write failing readiness tests**

Add tests that ingest readiness with:

```ts
ruleReadiness: [
  {
    ruleId: 'rule_queue_1',
    geometryId: 'cal_poly_queue_1',
    intent: 'queue_zone',
    status: 'ready',
    supportedMetrics: ['queueDepth', 'occupancy', 'subjectCount'],
    aiGeometryHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    errors: [],
    warnings: [],
    checkedAt: '2026-05-26T10:00:00.000Z',
  },
];
```

Expected new behavior:

- `ready` report requires every advanced published rule to have `status=ready`
- blocked rule readiness is visible in API response
- web formatter shows the first blocked rule reason

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/topology test -- services/camera-calibration-readiness.service.spec.ts
pnpm --filter @veyviz/api-gateway test -- src/api/topology/camera-calibration-readiness.service.spec.ts
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-readiness.spec.ts
```

- [ ] **Step 3: Extend shared readiness schema**

Add `CameraCalibrationRuleReadinessSchema` and `ruleReadiness` to readiness ingest/response schemas.

- [ ] **Step 4: Persist and validate rule readiness**

Add `ruleReadiness` to topology readiness model. In service validation, compare published advanced rules against readiness rows for the same calibration version.

- [ ] **Step 5: Update gateway and web helpers**

Gateway forwards the extended payload. Web helper summarizes `ready`, `blocked`, `stale`, and `error` per rule.

- [ ] **Step 6: Run GREEN**

```powershell
pnpm --filter @veyviz/topology test -- services/camera-calibration-readiness.service.spec.ts
pnpm --filter @veyviz/api-gateway test -- src/api/topology/camera-calibration-readiness.service.spec.ts
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-readiness.spec.ts
pnpm --filter @veyviz/shared run build
```

- [ ] **Step 7: Commit**

```powershell
git add libs/shared/src services/topology/src services/api-gateway/src apps/web/lib/calibration
git commit -m "feat: add per-rule calibration readiness"
```

---

### Task 7: Analytics Measurement Parsing And Criteria Projection

**Files:**

- Create: `services/analytics/src/models/ai-rule-criteria.model.ts`
- Modify: `services/analytics/src/modules/shared-domain-imports.ts`
- Modify: `services/analytics/src/services/analytics.service.ts`
- Modify: `services/analytics/src/services/analytics.service.spec.ts`
- Modify: `services/analytics/src/models/operations-observation.model.ts`
- Modify: `services/analytics/src/models/operations-ledger-event.model.ts`

- [ ] **Step 1: Write failing analytics parser tests**

Extend `analytics.service.spec.ts` with:

- queue Redis item extracts `intent`, `ruleId`, `geometryId`, `criteriaHash`, `queueDepth`, `occupancy`, `subjectCount`
- dwell item extracts `dwellSeconds`
- restricted item extracts `occupancy` and optional `dwellSeconds`
- malformed event with missing `criteriaHash` is not forwarded as advanced measurement

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/analytics test -- services/analytics.service.spec.ts
```

- [ ] **Step 3: Register analytics criteria model**

Create `services/analytics/src/models/ai-rule-criteria.model.ts` using the same `ai_rule_criteria` collection. Analytics reads the active criteria projection; topology/gateway remain the only writers.

- [ ] **Step 4: Extend analytics correlation type**

Update analytics event normalization so all advanced measurement events preserve:

- `intent`
- `ruleId`
- `geometryId`
- `criteriaHash`
- `queueDepth`
- `occupancy`
- `subjectCount`
- `dwellSeconds`

Normalize snake_case upstream fields to canonical camelCase before validation.

- [ ] **Step 5: Persist measurement fields**

Add `intent`, `geometryId`, `criteriaHash`, `criteriaRevisionId`, `queueDepth`, `subjectCount`, and `dwellSeconds` to operation observation/event models where needed.

- [ ] **Step 6: Run GREEN**

```powershell
pnpm --filter @veyviz/analytics test -- services/analytics.service.spec.ts
pnpm --filter @veyviz/analytics run build
```

- [ ] **Step 7: Commit**

```powershell
git add services/analytics/src
git commit -m "feat: parse advanced AI measurement events"
```

---

### Task 8: Schedule Engine And Operations Ledger Evaluation

**Files:**

- Create: `services/analytics/src/services/ai-rule-schedule.ts`
- Create: `services/analytics/src/services/ai-rule-schedule.spec.ts`
- Modify: `services/analytics/src/services/operations-ledger-rule-engine.ts`
- Modify: `services/analytics/src/services/operations-ledger-rule-engine.spec.ts`
- Modify: `services/analytics/src/services/operations-ledger.service.ts`
- Modify: `services/analytics/src/services/operations-ledger.service.spec.ts`

- [ ] **Step 1: Write failing schedule tests**

Create `ai-rule-schedule.spec.ts` for:

- start boundary active
- end boundary inactive
- overnight windows
- week boundary windows
- invalid timezone rejected by criteria parser
- overlapping windows rejected by criteria parser
- `always_active` explicit

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/analytics test -- services/ai-rule-schedule.spec.ts
```

- [ ] **Step 3: Implement schedule evaluator**

Create a pure helper:

```ts
export function isAiRuleScheduleActive(occurredAtIso: string, schedule: AiRuleSchedule): boolean;
```

Use `Intl.DateTimeFormat` with the configured IANA timezone to derive weekday and local `HH:mm`. Keep start inclusive and end exclusive.

- [ ] **Step 4: Write failing ledger tests**

Add tests for:

- queue threshold creates Operations Ledger event only when active schedule and `queueDepth > threshold`
- dwell creates event when `dwellSeconds > dwellThresholdSeconds`
- restricted creates event when schedule active and `occupancy >= presenceThreshold`
- criteria hash mismatch dead-letters
- stale calibration or topology cursor dead-letters

- [ ] **Step 5: Implement criteria-backed evaluation**

In `OperationsLedgerService.evaluateAnalyticsEvents`, load active `AiRuleCriteriaEntity` rows for matched tenant/registry/camera/calibration. Match by `ruleId`, `geometryId`, and `criteriaHash`. Pass criteria to the rule engine. Dead-letter events when criteria is missing, inactive, mismatched, or invalid.

- [ ] **Step 6: Run GREEN**

```powershell
pnpm --filter @veyviz/analytics test -- services/ai-rule-schedule.spec.ts services/operations-ledger-rule-engine.spec.ts services/operations-ledger.service.spec.ts
pnpm --filter @veyviz/analytics run build
```

- [ ] **Step 7: Commit**

```powershell
git add services/analytics/src
git commit -m "feat: apply advanced AI rule criteria in ledger"
```

---

### Task 9: LPR Gate Correlation

**Files:**

- Modify: `services/api-gateway/src/dto/lpr.dto.ts`
- Modify: `services/api-gateway/src/api/lpr/lpr.controller.spec.ts`
- Modify: `services/analytics/src/models/lnpr-event.model.ts`
- Modify: `services/analytics/src/models/lpr-visit-session.model.ts`
- Modify: `services/analytics/src/services/analytics.service.ts`
- Modify: `services/analytics/src/services/analytics.service.spec.ts`
- Modify: `apps/web/app/[locale]/lnpr/page.tsx`
- Modify: `apps/web/tests/e2e/lnpr.spec.ts`

- [ ] **Step 1: Write failing LPR DTO tests**

Extend `lpr.controller.spec.ts` so recognition ingest accepts:

```ts
gate: {
  intent: 'lpr_gate',
  registryId: 'cam-reg-1',
  calibrationVersion: 12,
  topologyCursor: 'topo-abc',
  ruleId: 'rule_lpr_gate_1',
  geometryId: 'cal_line_lpr_gate_1',
  criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
}
```

and rejects producer-supplied `sessionId`, `policyStatus`, or `gateDecision`.

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/api-gateway test -- src/api/lpr/lpr.controller.spec.ts
```

- [ ] **Step 3: Extend DTO and analytics models**

Add optional strict `gate` correlation object to `LprRecognitionIngestSchema`. Add matching correlation fields to `LnprEventEntity` and `LprVisitSessionEntity`.

- [ ] **Step 4: Implement gate eligibility**

Analytics persists gate proof only when correlation matches an active `lpr_gate` criteria row and readiness is ready. Legacy LNPR remains visible but has `gateEligible=false`.

- [ ] **Step 5: Update LNPR UI**

Show gate proof on LNPR visit rows when present:

- rule name or rule ID
- calibration version
- criteria revision/hash
- readiness state
- gate eligible / not eligible

- [ ] **Step 6: Run GREEN**

```powershell
pnpm --filter @veyviz/api-gateway test -- src/api/lpr/lpr.controller.spec.ts
pnpm --filter @veyviz/analytics test -- services/analytics.service.spec.ts
pnpm --filter @veyviz/web exec playwright test tests/e2e/lnpr.spec.ts --project=chromium -g "LPR browser slice"
```

- [ ] **Step 7: Commit**

```powershell
git add services/api-gateway/src services/analytics/src apps/web/app/[locale]/lnpr apps/web/tests/e2e/lnpr.spec.ts
git commit -m "feat: correlate LPR visits to calibration gates"
```

---

### Task 10: Web Mapper, Criteria Client, And Drawing UI

**Files:**

- Modify: `apps/web/lib/calibration/camera-calibration-mapper.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-mapper.spec.ts`
- Modify: `apps/web/lib/calibration/camera-calibration-client.ts`
- Create: `apps/web/lib/calibration/ai-rule-criteria-client.ts`
- Create: `apps/web/lib/calibration/ai-rule-criteria-client.spec.ts`
- Modify: `apps/web/lib/pwa/polygons.ts`
- Modify: `apps/web/app/web-api/polygons/route.spec.ts`
- Modify: `apps/web/components/drawing/VideoCanvasOverlay.tsx`
- Modify: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`

- [ ] **Step 1: Write failing mapper tests**

Update `camera-calibration-mapper.spec.ts` to prove:

- queue, dwell, restricted, and LPR gate round-trip through ROI state
- Baggage Watch remains absent from publishable calibration
- stale cached advanced fields are normalized into the new strict shape
- policy fields are not written into calibration

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts
```

- [ ] **Step 3: Implement mapper support**

Add advanced intent options and colors. Map:

- `queue_zone` -> polygon `areaType: 'queue'`
- `dwell_zone` -> polygon `areaType: 'dwell'`
- `restricted_zone` -> polygon `areaType: 'restricted'` or `custom` with rule intent if shared area type cannot expand safely
- `lpr_gate` -> line `lineType: 'lpr_gate'`

Ensure thresholds, schedules, and severities are not included in calibration draft payload.

- [ ] **Step 4: Add criteria client tests**

Create `ai-rule-criteria-client.spec.ts` proving:

- list path is `/web-api/topology/cameras/:registryId/ai-rule-criteria`
- activate path posts strict criteria
- non-OK response throws a useful error

- [ ] **Step 5: Add criteria UI**

In `VideoCanvasOverlay.tsx`, move advanced presets out of deferred list and add intent-specific controls:

- Queue: queue depth threshold, optional crowd threshold, schedule, severity
- Dwell: dwell seconds, optional min confidence, schedule, severity
- Restricted: presence threshold, always active / schedule, severity
- LPR Gate: gate direction, automation allowed, schedule, severity

Keep Baggage Watch disabled.

- [ ] **Step 6: Add downstream panels**

Update Integration Flow, Downstream Impact, and Avoid Naive Setup to show:

- criteria revision status
- per-rule readiness
- last topology cursor
- last criteria hash acknowledgement
- last dead-letter reason
- affected downstream surfaces

- [ ] **Step 7: Add E2E tests**

Update `drawing-ai-rules.spec.ts` to cover:

- each advanced tool can be selected
- criteria panel changes with selected intent
- Baggage Watch remains disabled
- invalid criteria blocks publish
- valid queue/dwell/restricted/LPR criteria enables publish
- no user-configurable webhook URL appears

- [ ] **Step 8: Run GREEN**

```powershell
pnpm --filter @veyviz/web test -- lib/calibration/camera-calibration-mapper.spec.ts lib/calibration/ai-rule-criteria-client.spec.ts
pnpm --filter @veyviz/web exec playwright test tests/e2e/drawing-ai-rules.spec.ts --project=chromium
pnpm --filter @veyviz/web run build
```

- [ ] **Step 9: Commit**

```powershell
git add apps/web
git commit -m "feat: enable advanced drawing rule criteria UI"
```

---

### Task 11: Downstream UI And Report Surfaces

**Files:**

- Modify: `apps/web/components/operations-ledger/operations-ledger-workspace.tsx`
- Modify: `apps/web/lib/operations-ledger.ts`
- Modify: `libs/shared/src/domain/report-contract.ts`
- Modify: `apps/web/tests/e2e/lnpr.spec.ts`
- Modify: `apps/web/tests/e2e/drawing-ai-rules.spec.ts`

- [ ] **Step 1: Write failing UI assertions**

Add E2E assertions that downstream panels show:

- Dashboard status for advanced rules
- Analytics updated/blocked state
- LNPR gate proof state
- Alerts affected count
- Reports updated state
- Audit tracked state
- Operations Ledger rule health

- [ ] **Step 2: Run RED**

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/drawing-ai-rules.spec.ts --project=chromium
```

- [ ] **Step 3: Extend client types**

Add optional advanced fields to operations ledger and report client types:

- `intent`
- `geometryId`
- `criteriaRevisionId`
- `criteriaHash`
- `lastDeadLetterReason`
- `ruleReadinessStatus`

- [ ] **Step 4: Render downstream state**

Update Operations Ledger and report-facing UI so advanced rule events display calibration version, criteria revision, and readiness state.

- [ ] **Step 5: Run GREEN**

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/drawing-ai-rules.spec.ts --project=chromium
pnpm --filter @veyviz/web run build
```

- [ ] **Step 6: Commit**

```powershell
git add apps/web libs/shared/src/domain/report-contract.ts
git commit -m "feat: show advanced rule downstream status"
```

---

### Task 12: Review, Verification, ChatGPT Re-Review, And Deployment

**Files:**

- No new implementation files. This task validates and ships the completed feature.

- [ ] **Step 1: Run focused local verification**

Run:

```powershell
pnpm --filter @veyviz/shared run build
pnpm --filter @veyviz/web test -- lib/calibration/advanced-ai-rule-contract.spec.ts lib/calibration/camera-calibration-mapper.spec.ts lib/calibration/camera-calibration-readiness.spec.ts lib/calibration/ai-rule-criteria-client.spec.ts
pnpm --filter @veyviz/topology test -- services/ai-rule-criteria.service.spec.ts services/camera-calibrations.service.spec.ts services/camera-calibration-readiness.service.spec.ts services/camera-calibration-acceptance.service.spec.ts services/cameras.service.spec.ts
pnpm --filter @veyviz/api-gateway test -- src/api/topology/ai-rule-criteria.service.spec.ts src/api/topology/camera-calibration-readiness.service.spec.ts src/api/lpr/lpr.controller.spec.ts src/auth/oidc.guard.spec.ts
pnpm --filter @veyviz/analytics test -- services/ai-rule-schedule.spec.ts services/analytics.service.spec.ts services/operations-ledger-rule-engine.spec.ts services/operations-ledger.service.spec.ts
pnpm --filter @veyviz/web exec playwright test tests/e2e/drawing-ai-rules.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/lnpr.spec.ts --project=chromium -g "LPR browser slice"
pnpm run check:i18n
git diff --check
```

- [ ] **Step 2: Run builds**

Run:

```powershell
pnpm --filter @veyviz/web run build
pnpm --filter @veyviz/topology run build
pnpm --filter @veyviz/api-gateway run build
pnpm --filter @veyviz/analytics run build
```

- [ ] **Step 3: Request Codex code review**

Use `superpowers:requesting-code-review` with:

- Description: advanced AI rule intents with sidecar criteria and correlated measurement contracts
- Requirements: this plan and `docs/superpowers/specs/2026-05-26-advanced-ai-rule-intents-design.md`
- Base SHA: commit before Task 1
- Head SHA: current task head

Fix Critical and Important findings before deploy.

- [ ] **Step 4: Send implementation evidence to ChatGPT agent**

Use the Chrome `Veyviz` profile and Rahul project thread. Send:

- final diff summary
- test commands and results
- screenshots or Playwright proof
- explicit ASVS L2 controls
- deployment plan

Wait for ChatGPT response. If it returns `BLOCK` or `REVISE`, fix and re-review.

- [ ] **Step 5: Deploy using repo deployment skill**

Use the repo `deploy-test` skill. For GKE live deployment, preserve live values and deploy only changed images/services. Do not change DNS, Secret Manager, VM provisioning, or `.env.vm`.

- [ ] **Step 6: Run live proof**

Run live checks required by repo context:

```powershell
node tools/quality/runtime-slo-security-check.mjs
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/drawing-ai-rules.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/lnpr.spec.ts --project=chromium -g "LPR browser slice"
```

Add a signed-in live Drawing proof that draws Queue, Dwell, Restricted, and LPR Gate rules, saves draft, activates criteria, publishes, receives readiness, and verifies downstream impact panels.

- [ ] **Step 7: Update task state and final commit/push**

Update `context/CURRENT_TASK.md` with:

- commit SHAs
- image digests
- deployment revision
- commands run
- live proof artifacts
- residual gaps
- rollback command

Run:

```powershell
git status --short
git push origin HEAD
```

Return final status only after all verification evidence exists.

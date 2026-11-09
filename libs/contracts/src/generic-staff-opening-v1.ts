import {z} from 'zod';
import {ref} from './response-policy-v1';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
// These are retained owner identities, not a substitute for the owner's readback.
export const GenericStaffTaskOpeningSchema=z.object({
  sourceKind:z.literal('generic_alert'),incidentId:ref,siteId:ref,registryId:ref,
  openingAlertId:ref,sourceEventId:ref,sourceActionableId:ref,sourceActionableHash:digest,
  admissionDigest:digest,catalogBindingDigest:digest,
}).strict().refine(value=>value.openingAlertId===value.sourceEventId,'Committed Alert event identity required');
export type GenericStaffTaskOpening=z.infer<typeof GenericStaffTaskOpeningSchema>;
export const GENERIC_LEDGER_OPENING_COMMAND='alerts.ledger.generic-task.opening.resolve.v1' as const;
export const ResolveGenericLedgerOpeningBodySchema=z.object({incidentId:ref,sourceActionableId:ref,
  allowedCameraIds:z.array(ref).min(1).max(500).refine(ids=>new Set(ids).size===ids.length),
}).strict();
export const ResolveGenericLedgerOpeningPayloadSchema=z.object({tenantId:ref,
  internalToken:z.string().min(1).max(4096),body:ResolveGenericLedgerOpeningBodySchema,
}).strict();
const time=z.number().int().nonnegative().safe().max(8_640_000_000_000_000);
export const GenericStaffSourceDisplaySchema=z.object({typeKey:ref,typeLabel:z.string().trim().min(1).max(200),
  category:z.enum(['operational','suspicious']),severity:z.enum(['low','medium','high','critical']),
  occurredAtMs:time,receivedAtMs:time,timeAssurance:z.enum(['unverified','bounded']),
}).strict();
const snapshotObjectKey=z.string().min(1).max(240).refine(value=>value===value.trim()&&
  !/[\\%?#:\u0000-\u001f\u007f]/u.test(value)&&value.split('/').every(part=>part&&part!=='.'&&part!=='..'));
// A retained owner reference does not attest that the underlying bytes are currently readable.
export const GenericStaffSourceEvidenceSchema=z.discriminatedUnion('available',[
  z.object({available:z.literal(false),reason:z.literal('source_media_unavailable')}).strict(),
  z.object({available:z.literal(true),refs:z.object({snapshotObjectId:snapshotObjectKey}).strict()}).strict(),
]);
export const ResolveGenericLedgerOpeningResultSchema=z.object({version:z.literal(1),tenantId:ref,
  workspaceGeneration:z.number().int().nonnegative().safe(),opening:GenericStaffTaskOpeningSchema,
  display:GenericStaffSourceDisplaySchema,evidence:GenericStaffSourceEvidenceSchema,
}).strict().refine(value=>!value.evidence.available||value.evidence.refs.snapshotObjectId.startsWith(
  `tenants/${value.tenantId}/alerts/${value.opening.openingAlertId}/`),'Committed Alert media namespace required');

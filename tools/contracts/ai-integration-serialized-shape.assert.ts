// Compile-time proof for contract request l4-1 §2: the AiIntegration record as it crosses the
// wire carries ISO strings, not Date. L4's aggregate stores `readinessGates[].at` as a Date and
// spreads it unchanged; the Nest TCP transport JSON-serializes the payload, turning every Date
// into a string. This file asserts that the SERIALIZED shape is assignable to the contract types
// — which holds only while the contract's `at` is `string`. Flip it to `Date` and the
// `serializedGate` assignment below stops compiling.
//
// Typechecked by tools/contracts/ai-integration-serialized-shape.assert.test.mjs (in the
// contracts:test bundle). A runtime import of these would be pointless — the whole proof is that
// tsc accepts the file.

import type {
  AiIntegrationReadinessGate,
  AiIntegrationRecord,
} from '../../libs/contracts/src/tenancy-commands';

// What JSON.stringify does to a value: Date -> string, arrays and objects recurse, everything
// else is untouched. `undefined`-valued optional properties are dropped on the wire, but an
// optional property typed `T | undefined` stays assignable to the same optional on the far side,
// so the mapped type keeps the `?` modifier and lets `Jsonify<Date | undefined>` widen to
// `string | undefined`.
type Jsonify<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Jsonify<U>[]
    : T extends object
      ? { [K in keyof T]: Jsonify<T[K]> }
      : T;

// The gate as L4's aggregate STORES it: `at` is a Date. Mirrored locally because L0 cannot import
// L4's unmerged branch. `stage`/`outcome`/`detailSafe` are pulled off the contract so this half
// cannot silently drift from it.
type StoredReadinessGate = {
  stage: AiIntegrationReadinessGate['stage'];
  outcome: AiIntegrationReadinessGate['outcome'];
  at?: Date;
  detailSafe?: string;
};

// After serialization the stored gate's `at` is a string. This assignment is the proof: it holds
// iff the contract's `at` is `string`.
const serializedGate: AiIntegrationReadinessGate = {} as Jsonify<StoredReadinessGate>;
void serializedGate;

// The direct positive: an ISO-string `at` type-checks.
const okGate: AiIntegrationReadinessGate = {
  stage: 'IDENTITY_ISSUED',
  outcome: 'PENDING',
  at: new Date().toISOString(),
};
void okGate;

// A whole serialized record must be assignable too — the record already declares its timestamps
// as strings, so this pins that they stayed strings.
const wireRecord: AiIntegrationRecord = {
  id: 'i1',
  tenantId: 't1',
  name: 'n',
  mode: 'external',
  desiredState: 'DISABLED',
  observedState: 'PENDING',
  readinessGates: [okGate],
  capabilityPack: [],
  siteIds: [],
  cameraAssignments: [
    { cameraId: 'c1', assignedAt: new Date().toISOString(), refusedResultCount: 0 },
  ],
  subscriptionIds: [],
  entitlementRevision: 0,
  createdBy: 'op',
};
void wireRecord;

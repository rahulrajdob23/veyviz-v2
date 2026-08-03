// Compile-time guard. Nothing imports this file on purpose - it is not dead code.
//
// Eight schema fields carry arbitrary caller-supplied JSON: alert `payload` and `extras`,
// recording `meta`, and the operations-ledger `health`, `measurement` (x2), `payload` and
// `parameters`. They were declared `z.record(z.any())`, which infers `Record<string, any>`,
// so `alert.payload.siteName` type-checked as a `string` in every consumer while nothing had
// ever established it was one. `z.any()` and `z.unknown()` parse identically at runtime, so
// no test can tell them apart and reverting the fix would be invisible - which is what this
// file is for. Switching any of these back to `z.any()` fails the `@veyviz/shared` build.
//
// It compiles to an empty module; `tsconfig.build.json` includes it because it includes `src`.

import type { Alert } from './domain/alert';
import type {
  OperationsLedgerEventContractEnvelope,
  OperationsObservation,
  OperationsRule,
} from './domain/operations-ledger';
import type { RecordingModel } from './domain/recording';
import type { AlertEvent } from './schemas/alert';

// `0 extends 1 & T` is only true when T is `any`. The failing branch must be `false`
// rather than `never`, because `never` is assignable to everything and a tuple of
// `never` would compile happily - which is how the first version of this guard passed
// while `z.any()` was still in the schema.
type NotAny<T> = 0 extends 1 & T ? false : true;
type AllTrue<T extends true[]> = T;

export type WirePayloadsAreUnknown = AllTrue<
  [
    NotAny<NonNullable<Alert['extras']>[string]>,
    NotAny<AlertEvent['payload'][string]>,
    NotAny<NonNullable<RecordingModel['meta']>[string]>,
    NotAny<NonNullable<OperationsLedgerEventContractEnvelope['evidence']['health']>[string]>,
    NotAny<OperationsLedgerEventContractEnvelope['measurement'][string]>,
    NotAny<OperationsLedgerEventContractEnvelope['payload'][string]>,
    NotAny<OperationsObservation['measurement'][string]>,
    NotAny<OperationsRule['parameters'][string]>,
  ]
>;

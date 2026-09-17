/**
 * A tiny in-memory stand-in for the two mongoose models the operation engine drives.
 *
 * It exists because the properties this increment has to prove are CONCURRENCY properties — two
 * pollers racing one row, a lease expiring under a dead worker, a crash between two writes — and
 * a hand-rolled `jest.fn()` returning canned values cannot express any of them: it answers
 * whatever the test said, in whatever order the test said, so an engine that claimed with a
 * non-atomic read-then-write would pass.
 *
 * Three behaviours are therefore load-bearing and are NOT incidental:
 *
 * 1. `findOneAndUpdate` matches and mutates SYNCHRONOUSLY, at call time. That is what a real
 *    single-document Mongo update guarantees, and it is what makes the atomic claim win a race.
 * 2. `find` / `findOne` yield to the microtask queue before answering. A real query is a round
 *    trip, and an engine that read a row and then wrote it back would interleave with a second
 *    replica exactly here. Without the yield, a broken read-then-write engine would still look
 *    atomic because JavaScript never gave the other caller a turn.
 * 3. No reference crosses this boundary in EITHER direction — reads copy out, writes copy in, and
 *    both copies are DEEP. A real query returns bytes off a wire, so a later writer cannot
 *    retroactively change what an earlier reader is holding — and that is precisely what a
 *    compare-and-set is compared against. Handing out the live reference made a second writer's
 *    `$set` reach into the first worker's `tenant` and update it in place, so a stale CAS filter
 *    matched itself and every fence looked like it held. Tests then passed for the wrong reason:
 *    the protection they attributed to a lease renewal was really pointer aliasing.
 *
 *    THE COPY HAS TO BE DEEP, and a shallow one is how this claim came to be false while it was
 *    written down as true. The first version of this note said "no outside reference survives" over
 *    a spread plus a hand-listed `stepResults` clone: every OTHER nested object, array and date
 *    still aliased both ways, so the same wrong-reason pass was one nested field away from coming
 *    back. `structuredClone` is the whole mechanism — it handles nested objects, arrays and dates,
 *    and it is the standard library rather than a hand-rolled walk that would need its own tests.
 *
 *    A value `structuredClone` REFUSES — a function, a symbol, a `WeakMap`, a `Proxy`, or a plain
 *    object with any of those nested inside it — is not silently passed through: `copy` below turns
 *    the `DataCloneError` into a NAMED error of its own (it does not rethrow the original, whose
 *    message says nothing about this boundary), because a fake that quietly fell back to sharing the
 *    reference for exactly the values it could not clone would reintroduce this defect in the one
 *    place nobody would look. Mongo documents are plain data; anything else here is a test
 *    constructing something Mongo could not store either. That refusal has its own test —
 *    `tenant-operation.engine.spec.ts`, "fake-mongo refuses a value it cannot deep-copy" — because a
 *    guarantee written down with nothing checking it is the shape of defect this note exists about.
 *
 *    NOT refused, and worth knowing: an ordinary class instance clones FINE and comes back as a
 *    plain object with its prototype dropped. That is silent, and it is correct for this fake —
 *    a real `.lean()` read returns plain data too — but do not read the refusal as prototype safety.
 *
 * Unique indexes are enforced on insert with Mongo's real duplicate-key code (11000), because the
 * create path branches on that code and a fake that threw a plain Error would let a wrong branch
 * pass.
 */

export type FakeDocument = Record<string, unknown>;

/**
 * Deep copy, or a loud refusal — never a silent fall back to sharing the reference. See note 3.
 *
 * The refusal branch is exercised by "fake-mongo refuses a value it cannot deep-copy" in
 * `tenant-operation.engine.spec.ts`. Delete that test and this becomes an unchecked promise again.
 */
function copy<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch (error) {
    throw new Error(
      `fake-mongo: value is not structured-cloneable, so it cannot cross the store boundary ` +
        `without aliasing (${error instanceof Error ? error.name : 'non-error throw'})`,
    );
  }
}

function isPlainCondition(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && !(value instanceof Date) && !Array.isArray(value)
  );
}

export function matchesFilter(document: FakeDocument, filter: FakeDocument): boolean {
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      const branches = condition as FakeDocument[];
      if (!branches.some((branch) => matchesFilter(document, branch))) return false;
      continue;
    }
    if (key === '$and') {
      // Symmetric with `$or` above. Needed since AiIntegrationService.writeFenced moved the
      // caller's compare-and-set guard into `$and` so it can only narrow the match and can never
      // overwrite the tenant clause beside it.
      //
      // Worth knowing how this failed before: `$and` fell through to the generic branch below,
      // where `document['$and']` is undefined and the condition is an array, so `value !== condition`
      // made EVERY filter miss. `updateOneSync` then reported matchedCount 0, which the service
      // correctly reads as a lost compare-and-set — so the fake turned "the fake cannot read this
      // operator" into "another writer beat you", a plausible-looking 409 rather than an error.
      // Unlike the `unsupported condition` throw further down, this failure mode was silent.
      const clauses = condition as FakeDocument[];
      if (!clauses.every((clause) => matchesFilter(document, clause))) return false;
      continue;
    }
    const value = document[key];
    if (isPlainCondition(condition)) {
      if ('$lte' in condition) {
        const bound = condition.$lte as Date;
        if (!(value instanceof Date) || value.getTime() > bound.getTime()) return false;
        continue;
      }
      if ('$lt' in condition) {
        // Numeric, and TYPE-BRACKETED like the real thing: a missing or non-numeric field does not
        // match `{$lt: n}` in MongoDB either, so `stampConfigurationRevision`'s monotonic filter
        // behaves the same here as it does against the driver. Both revision fields carry
        // `required: true, default: 0` on the model, so absent is not reachable through it.
        const bound = condition.$lt as number;
        if (typeof value !== 'number' || !(value < bound)) return false;
        continue;
      }
      if ('$exists' in condition) {
        if (Object.prototype.hasOwnProperty.call(document, key) !== condition.$exists) return false;
        continue;
      }
      if ('$in' in condition) {
        // `null` IN THE LIST MATCHES A MISSING FIELD, exactly as MongoDB does, and that equivalence
        // is the whole reason this operator is here. `composeModules` compares a module revision of
        // 0 against rows that predate the field entirely — the D15 migration deliberately leaves a
        // plan it does not recognise untouched — so its compare-and-set filter is `{$in: [0, null]}`.
        // A fake that matched only the literal values would report `matchedCount: 0` for a row that
        // really does match, and the service reads that as "another writer beat you": the same
        // silent wrong-answer shape the `$and` note above records.
        const options = condition.$in as unknown[];
        const present = Object.prototype.hasOwnProperty.call(document, key);
        const matched = options.some((option) =>
          option === null ? !present || value === null : value === option,
        );
        if (!matched) return false;
        continue;
      }
      throw new Error(`fake-mongo: unsupported condition on ${key}`);
    }
    if (value instanceof Date && condition instanceof Date) {
      if (value.getTime() !== condition.getTime()) return false;
      continue;
    }
    if (value !== condition) return false;
  }
  return true;
}

/**
 * Returns whether anything changed, which is what `modifiedCount` means.
 *
 * A `$set` of an identical value counts as modified here where real Mongo reports 0. The engine's
 * progress writes always change `stepResults`, so the difference cannot be reached — and erring
 * this way keeps the fake from making the claim-guard assertion pass for the wrong reason.
 */
function applyUpdate(document: FakeDocument, update: FakeDocument): boolean {
  let modified = false;
  for (const [key, value] of Object.entries((update.$set as FakeDocument) ?? {})) {
    // Copied IN, not stored by reference: an engine that `$set`s an object it still holds — a
    // recomputed `stepResults` array, say — would otherwise keep mutating the stored document after
    // the write, which is the same aliasing defect as handing the store out on a read.
    document[key] = copy(value);
    modified = true;
  }
  for (const [key, value] of Object.entries((update.$inc as Record<string, number>) ?? {})) {
    document[key] = ((document[key] as number) ?? 0) + value;
    modified = true;
  }
  for (const key of Object.keys((update.$unset as FakeDocument) ?? {})) {
    if (Object.prototype.hasOwnProperty.call(document, key)) {
      delete document[key];
      modified = true;
    }
  }
  return modified;
}

function compareBy(sort: Record<string, number>) {
  return (left: FakeDocument, right: FakeDocument) => {
    for (const [key, direction] of Object.entries(sort)) {
      const a = left[key];
      const b = right[key];
      const av = a instanceof Date ? a.getTime() : a;
      const bv = b instanceof Date ? b.getTime() : b;
      if (av === bv) continue;
      if (av === undefined) return 1;
      if (bv === undefined) return -1;
      return ((av as number) < (bv as number) ? -1 : 1) * direction;
    }
    return 0;
  };
}

export class FakeCollection {
  readonly documents: FakeDocument[] = [];

  constructor(
    private readonly uniqueIndexes: readonly (readonly string[])[] = [],
    private readonly defaults: FakeDocument = {},
  ) {}

  insert(document: FakeDocument): FakeDocument {
    const stored: FakeDocument = copy({ ...this.defaults, ...document });
    for (const index of this.uniqueIndexes) {
      const clash = this.documents.some((existing) =>
        index.every((key) => existing[key] === stored[key]),
      );
      if (clash) {
        throw Object.assign(new Error(`E11000 duplicate key on ${index.join('+')}`), {
          code: 11000,
        });
      }
    }
    this.documents.push(stored);
    // A SNAPSHOT, for the same reason every read hands one back: mongoose's `create()` answers a
    // document, not the stored bytes, and the create path holds what it returns for the rest of the
    // request. Returning `stored` made that caller's copy and the store the same object.
    return this.snapshot(stored);
  }

  /**
   * The unique indexes this collection enforces, in the `listIndexes` shape a boot check reads.
   * `insert` above enforces uniqueness; this is how a boot check confirms the index it relies on is
   * actually present, and a collection built with none is how a test proves that check fails closed.
   */
  listIndexShapes(): { name: string; key: Record<string, 1>; unique: boolean }[] {
    return [
      { name: '_id_', key: { _id: 1 }, unique: true },
      ...this.uniqueIndexes.map((index) => ({
        name: `${index.join('_')}_unique`,
        key: Object.fromEntries(index.map((field) => [field, 1])) as Record<string, 1>,
        unique: true,
      })),
    ];
  }

  /**
   * A deep copy, so a caller mutating a result cannot reach into the store — and, the half that
   * turned out to matter more, so the store mutating cannot reach into a result a caller is still
   * holding. See behaviour 3 in the header.
   *
   * It used to be a spread plus a hand-listed `stepResults` clone, which is neither of those things
   * for any OTHER nested value: one field deep by name, everything else aliased.
   */
  snapshot(document: FakeDocument): FakeDocument {
    return copy(document);
  }

  findSync(filter: FakeDocument): FakeDocument[] {
    return this.documents.filter((document) => matchesFilter(document, filter));
  }

  findOneAndUpdateSync(
    filter: FakeDocument,
    update: FakeDocument,
    options: { new?: boolean; sort?: Record<string, number> } = {},
  ): FakeDocument | null {
    const candidates = this.findSync(filter);
    if (options.sort) candidates.sort(compareBy(options.sort));
    const target = candidates[0];
    if (!target) return null;
    applyUpdate(target, update);
    return this.snapshot(target);
  }

  /**
   * Both counts, because the engine reads both and they mean different things: `matchedCount` is
   * "the compare-and-set filter still described the row", `modifiedCount` is "and the write
   * changed something". A fake that reported only one of them would let a CAS whose filter missed
   * look identical to one that matched and wrote the same value.
   */
  updateOneSync(
    filter: FakeDocument,
    update: FakeDocument,
  ): { matchedCount: number; modifiedCount: number } {
    const target = this.findSync(filter)[0];
    if (!target) return { matchedCount: 0, modifiedCount: 0 };
    return { matchedCount: 1, modifiedCount: applyUpdate(target, update) ? 1 : 0 };
  }
}

type Chain = { sort(): Chain; lean(): Chain; exec(): Promise<unknown> };

function chain(settle: () => Promise<unknown>): Chain {
  const self: Chain = {
    sort: () => self,
    lean: () => self,
    exec: settle,
  };
  return self;
}

/**
 * A PROJECTION IS REFUSED, NOT HONOURED AND NOT IGNORED — and the third of those is what this
 * function exists to stop, because it was already costing something.
 *
 * `find(filter, projection)` used to reach a one-argument implementation, so JavaScript dropped the
 * second argument on the floor and every document came back whole. Measured on the D15 migration
 * sweep: deleting `planId` from its projection left the tenancy suite GREEN at 570/570, while
 * against a real Mongo the sweep would have read no `planId` at all, `migratedModuleSetFor(undefined)`
 * would have returned `undefined` for every row, and the entire migration would have been a no-op
 * that logged "0 tenant(s) converted" and booted green — every existing customer silently losing the
 * modules they bought. Fixture-vs-wire, which this repository has recorded by name for months.
 *
 * HONOURING THEM WAS THE OTHER OPTION AND IS WORSE. Mongo's projection semantics are a language of
 * their own — inclusion and exclusion may not be mixed, `_id` is included unless excluded, nested
 * paths, `$slice`, `$elemMatch`, `$` — so a fake that "supports projections" is a second
 * implementation of that language which is subtly different from the first. That is the same defect
 * class one level over: a test green against a behaviour the wire does not have. Refusing costs
 * three lines and converts a silent blindness into a loud one.
 *
 * There is no projection anywhere in `services/tenancy/src` today (checked, not assumed), so this
 * refuses nothing that exists. It refuses the next one, at the moment it is written.
 *
 * ALL THREE READ DOORS, NOT TWO. `find` and `findOne` take the projection positionally and were
 * guarded from the start; `findOneAndUpdate` takes it inside `options` and was NOT, which is the
 * identical blindness one door over — the whole document comes back and the test is green against a
 * shape the driver never produces. `.select()` is unreachable by construction: `chain()` has no such
 * method, so it is a compile error rather than a silent pass.
 */
function refuseProjection(method: string, projection: unknown): void {
  if (projection === undefined) return;
  throw new Error(
    `fakeModel.${method} was given a projection, and this fake cannot honour one — it would return ` +
      'every field regardless, so the test would pass against a shape the real driver never ' +
      'produces. Read the whole document, or assert against a real Mongo.',
  );
}

/** Shaped like just enough of `Model<T>` for this service, and deliberately nothing more. */
export function fakeModel(collection: FakeCollection) {
  return {
    collection,
    // The two the boot index check calls. `createIndexes` is a no-op because the FakeCollection
    // already enforces its unique indexes; `listIndexes` reports them so the check can confirm the
    // one it depends on is present (or, on a collection built with none, prove it fails closed).
    createIndexes: async () => {},
    listIndexes: async () => collection.listIndexShapes(),
    create: async (document: FakeDocument) => collection.insert(document),
    find: (filter: FakeDocument = {}, projection?: FakeDocument) =>
      chain(async () => {
        refuseProjection('find', projection);
        await Promise.resolve();
        return collection.findSync(filter).map((document) => collection.snapshot(document));
      }),
    findOne: (filter: FakeDocument = {}, projection?: FakeDocument) =>
      chain(async () => {
        refuseProjection('findOne', projection);
        await Promise.resolve();
        const found = collection.findSync(filter)[0];
        return found ? collection.snapshot(found) : null;
      }),
    findOneAndUpdate: (
      filter: FakeDocument,
      update: FakeDocument,
      options?: {
        new?: boolean;
        sort?: Record<string, number>;
        /**
         * Declared so it can be REFUSED. `find` and `findOne` take their projection as a positional
         * argument and were guarded; this one takes it inside `options`, where a fake that ignores
         * it is the same silent blindness one door over — the returned document comes back whole and
         * the test passes against a shape the driver never produces. `fields` is Mongoose's
         * deprecated alias for the same thing, so it is refused too.
         */
        projection?: FakeDocument;
        fields?: FakeDocument;
      },
    ) => {
      refuseProjection('findOneAndUpdate', options?.projection ?? options?.fields);
      // Synchronous on purpose — see the header. Moving this into `exec` would make the atomic
      // claim and a read-then-write claim indistinguishable.
      const result = collection.findOneAndUpdateSync(filter, update, options);
      return chain(async () => result);
    },
    updateOne: (filter: FakeDocument, update: FakeDocument) => ({
      exec: async () => collection.updateOneSync(filter, update),
    }),
  };
}

export type FakeModel = ReturnType<typeof fakeModel>;

export const TENANT_DEFAULTS: FakeDocument = {
  schemaVersion: 1,
  planRevision: 0,
  entitlementRevision: 0,
  desiredConfigurationRevision: 0,
  observedConfigurationRevision: 0,
  // The schema's `default: 0` — and it is load-bearing here, not cosmetic. `reserveCell`'s fence
  // compares the epoch it read against the epoch on the row, so a seeded tenant with no epoch at all
  // would make every placement CAS miss on `undefined !== 0` and every placement test fail closed.
  provisioningEpoch: 0,
};

export const OPERATION_DEFAULTS: FakeDocument = {
  schemaVersion: 1,
  desiredRevision: 0,
  stepResults: [],
  attemptCount: 0,
};

export function tenantCollection(): FakeCollection {
  return new FakeCollection([['id'], ['slug']], TENANT_DEFAULTS);
}

export function operationCollection(): FakeCollection {
  return new FakeCollection(
    [['operationId'], ['tenantId', 'operationType', 'idempotencyKey']],
    OPERATION_DEFAULTS,
  );
}

/**
 * The key-alone unique index, which is the entire point of the collection: it is the only index in
 * this service that is global rather than tenant-scoped, and the create path's guarantee that two
 * different slugs cannot share one idempotency key rests on nothing else.
 */
export function createRequestCollection(): FakeCollection {
  return new FakeCollection([['idempotencyKey']], { schemaVersion: 1 });
}

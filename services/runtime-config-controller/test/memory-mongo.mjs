// In-memory stand-in for the subset of the Mongo driver the authority store
// uses. Shared by authority-store.test.mjs and authority-controller.test.mjs so
// the controller path can be exercised against the real store.

export class MemoryCursor {
  constructor(rows) {
    this.rows = rows;
  }
  async toArray() {
    return [...this.rows];
  }
  async *[Symbol.asyncIterator]() {
    yield* this.rows;
  }
  sort(spec) {
    this.rows.sort((a, b) => {
      for (const [key, direction] of Object.entries(spec)) {
        if (a[key] !== b[key]) return (a[key] < b[key] ? -1 : 1) * direction;
      }
      return 0;
    });
    return this;
  }
  limit(value) {
    this.rows = this.rows.slice(0, value);
    return this;
  }
}

export class MemoryCollection {
  constructor() {
    this.rows = new Map();
    this.indexes = [];
  }
  async createIndex(key, options) {
    this.indexes.push({ key, options });
    return 'test-index';
  }
  async findOne(filter) {
    if (filter._id !== undefined) return this.rows.get(filter._id) ?? null;
    return (
      [...this.rows.values()].find((row) =>
        Object.entries(filter).every(([key, value]) => row[key] === value),
      ) ?? null
    );
  }
  async updateOne(filter, update, options = {}) {
    if (update.$set?._id !== undefined) throw new Error('immutable _id');
    let current = this.rows.get(filter._id);
    if (!current && options.upsert) {
      current = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) };
      this.rows.set(filter._id, current);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }
    if (!current) return { matchedCount: 0, modifiedCount: 0 };
    if (filter.generation !== undefined && filter.generation !== current.generation) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    if (filter.version !== undefined && filter.version !== current.version) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    if (!matchesTopologyVersion(filter, current)) return { matchedCount: 0, modifiedCount: 0 };
    const rejectedRequestId = filter.processedRequestIds?.$ne;
    if (rejectedRequestId && current.processedRequestIds?.includes(rejectedRequestId)) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    Object.assign(current, update.$set ?? {});
    for (const key of Object.keys(update.$unset ?? {})) delete current[key];
    this.rows.set(filter._id, current);
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async insertOne(document) {
    if (this.rows.has(document._id)) throw new Error('duplicate');
    this.rows.set(document._id, { ...document });
    return { insertedId: document._id };
  }
  async replaceOne(filter, document) {
    const current = this.rows.get(filter._id);
    if (!current || current.version !== filter.version || !matchesTopologyVersion(filter, current))
      return { matchedCount: 0, modifiedCount: 0 };
    this.rows.set(filter._id, { ...document });
    return { matchedCount: 1, modifiedCount: 1 };
  }
  // Mongo semantics on purpose, empty filter included: `deleteMany({})` removes every row. The
  // store never calls it that way (`required(tenantId)` throws first), and a mutation that dropped
  // the tenant filter has to be able to do real damage here or the survival test proves nothing.
  async deleteMany(filter = {}) {
    let deletedCount = 0;
    for (const [id, row] of [...this.rows.entries()]) {
      if (Object.entries(filter).every(([key, value]) => row[key] === value)) {
        this.rows.delete(id);
        deletedCount += 1;
      }
    }
    return { deletedCount };
  }
  find(filter = {}) {
    const rows = [...this.rows.values()].filter((row) =>
      Object.entries(filter).every(([key, value]) => {
        if (value && typeof value === 'object' && '$lte' in value) return row[key] <= value.$lte;
        return row[key] === value;
      }),
    );
    return new MemoryCursor(rows);
  }
}

function matchesTopologyVersion(filter, current) {
  const expected = filter.topologyVersion;
  if (expected === undefined) return true;
  return expected?.$exists === false
    ? !Object.hasOwn(current, 'topologyVersion')
    : current.topologyVersion === expected;
}

export class MemoryDb {
  constructor() {
    this.collections = new Map();
  }
  collection(name) {
    if (!this.collections.has(name)) this.collections.set(name, new MemoryCollection());
    return this.collections.get(name);
  }
}

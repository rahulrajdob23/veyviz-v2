import { LegalService } from './legal.service';

type StoreDocument = Record<string, any>;

class QueryStub<T> {
  private sortValue: Record<string, 1 | -1> | null = null;
  constructor(private readonly resolve: () => T[]) {}

  sort(value: Record<string, 1 | -1>) {
    this.sortValue = value;
    return this;
  }

  lean() {
    return this;
  }

  exec() {
    const rows = [...this.resolve()];
    if (this.sortValue) {
      const entries = Object.entries(this.sortValue);
      rows.sort((left, right) => {
        for (const [field, direction] of entries) {
          const leftValue = left[field];
          const rightValue = right[field];
          if (leftValue === rightValue) continue;
          return leftValue > rightValue ? direction : -direction;
        }
        return 0;
      });
    }
    return Promise.resolve(rows);
  }
}

class InMemoryModel<T extends StoreDocument> {
  readonly rows: T[] = [];

  constructor(seed: T[] = []) {
    this.rows.push(...seed);
  }

  find(query: StoreDocument = {}) {
    return new QueryStub(() => this.rows.filter((row) => matches(row, query)));
  }

  updateOne(query: StoreDocument, update: StoreDocument, options?: { upsert?: boolean }) {
    const apply = async () => {
      const existing = this.rows.find((row) => matches(row, query));
      if (existing) {
        Object.assign(existing, update.$set ?? {});
        return { matchedCount: 1, upsertedCount: 0 };
      }
      if (!options?.upsert) {
        return { matchedCount: 0, upsertedCount: 0 };
      }
      const next = {
        ...query,
        ...(update.$setOnInsert ?? {}),
        ...(update.$set ?? {}),
      } as T;
      this.rows.push(next);
      return { matchedCount: 0, upsertedCount: 1 };
    };
    return { exec: apply };
  }
}

function matches(row: StoreDocument, query: StoreDocument): boolean {
  return Object.entries(query).every(([key, expected]) => {
    if (expected && typeof expected === 'object' && '$in' in expected) {
      return (expected.$in as unknown[]).includes(row[key]);
    }
    if (expected && typeof expected === 'object' && '$lte' in expected) {
      return row[key] <= expected.$lte;
    }
    return row[key] === expected;
  });
}

function createService(seedDocuments: StoreDocument[] = []) {
  const documents = new InMemoryModel(seedDocuments);
  const acceptances = new InMemoryModel();
  const service = new LegalService(documents as any, acceptances as any);
  return { service, documents, acceptances };
}

describe('LegalService', () => {
  it('returns current required legal documents with stable hashes', async () => {
    const { service } = createService();

    const first = await service.getCurrentRequiredDocuments('en');
    const second = await service.getCurrentRequiredDocuments('en');

    expect(first.data.map((doc) => doc.documentType).sort()).toEqual([
      'ai_acceptable_use_policy',
      'privacy_policy',
      'terms_and_conditions',
    ]);
    expect(first.data.every((doc) => doc.version === '2026-05-03')).toBe(true);
    expect(first.data.every((doc) => /^[a-f0-9]{64}$/.test(doc.documentHash))).toBe(true);
    expect(second.data.map((doc) => doc.documentHash)).toEqual(
      first.data.map((doc) => doc.documentHash),
    );
  });

  it('tracks missing, partial, complete, and duplicate acceptance status per tenant', async () => {
    const { service, acceptances } = createService();
    const principal = {
      tenantId: 'demo',
      principalType: 'user' as const,
      principalId: 'user-1',
      email: 'user@example.com',
    };

    const none = await service.getUserAcceptanceStatus(principal);
    expect(none.productAccessAllowed).toBe(false);
    expect(none.missingDocuments).toHaveLength(3);

    await acceptances.updateOne(
      {
        tenantId: 'demo',
        principalType: 'user',
        principalId: 'user-1',
        documentType: none.missingDocuments[0].documentType,
        documentVersion: none.missingDocuments[0].version,
      },
      {
        $setOnInsert: {
          documentHash: none.missingDocuments[0].documentHash,
          acceptedAt: new Date(),
        },
      },
      { upsert: true },
    ).exec();

    const partial = await service.getUserAcceptanceStatus(principal);
    expect(partial.productAccessAllowed).toBe(false);
    expect(partial.acceptedDocuments).toHaveLength(1);
    expect(partial.missingDocuments).toHaveLength(2);

    const accepted = await service.acceptRequiredDocuments({
      ...principal,
      ipAddress: '203.0.113.10',
      userAgent: 'jest',
      requestId: 'req-1',
      sessionId: 'sid-1',
    });
    expect(accepted.productAccessAllowed).toBe(true);
    expect(accepted.acceptedDocuments).toHaveLength(3);

    await service.acceptRequiredDocuments(principal);
    expect(acceptances.rows).toHaveLength(3);

    const otherTenant = await service.getUserAcceptanceStatus({
      ...principal,
      tenantId: 'other',
    });
    expect(otherTenant.productAccessAllowed).toBe(false);
    expect(otherTenant.missingDocuments).toHaveLength(3);
  });

  it('requires re-acceptance when a newer active document version exists', async () => {
    const { service, documents } = createService();
    const principal = {
      tenantId: 'demo',
      principalType: 'user' as const,
      principalId: 'user-1',
    };

    await service.acceptRequiredDocuments(principal);
    expect((await service.getUserAcceptanceStatus(principal)).productAccessAllowed).toBe(true);

    documents.rows.push({
      documentType: 'terms_and_conditions',
      version: '2026-06-01',
      locale: 'en',
      title: 'Updated terms',
      content: 'Updated legal text.',
      documentHash: service.hashLegalContent('Updated legal text.'),
      effectiveDate: new Date('2026-06-01T00:00:00.000Z'),
      requiredForProductAccess: true,
      active: true,
      createdAt: new Date('2026-06-01T00:00:00.000Z'),
      updatedAt: new Date('2026-06-01T00:00:00.000Z'),
    });

    const status = await service.getUserAcceptanceStatus(principal, 'en', new Date('2026-06-02'));
    expect(status.productAccessAllowed).toBe(false);
    expect(status.missingDocuments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          documentType: 'terms_and_conditions',
          version: '2026-06-01',
        }),
      ]),
    );
  });

  it('falls back per missing document type when localized legal documents are partial', async () => {
    const { service, documents } = createService();
    documents.rows.push({
      documentType: 'terms_and_conditions',
      version: '2026-05-04',
      locale: 'ar',
      title: 'Localized terms',
      content: 'Localized legal terms.',
      documentHash: service.hashLegalContent('Localized legal terms.'),
      effectiveDate: new Date('2026-05-04T00:00:00.000Z'),
      requiredForProductAccess: true,
      active: true,
    });

    const current = await service.getCurrentRequiredDocuments('ar', new Date('2026-05-05'));

    expect(current.data).toHaveLength(3);
    expect(current.data.find((doc) => doc.documentType === 'terms_and_conditions')).toMatchObject({
      locale: 'ar',
      version: '2026-05-04',
    });
    expect(current.data.find((doc) => doc.documentType === 'privacy_policy')).toMatchObject({
      locale: 'en',
      version: '2026-05-03',
    });
    expect(
      current.data.find((doc) => doc.documentType === 'ai_acceptable_use_policy'),
    ).toMatchObject({
      locale: 'en',
      version: '2026-05-03',
    });
  });
});

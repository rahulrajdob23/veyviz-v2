import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { ClientSession, Model } from 'mongoose';
import type { LegalPolicyPresentation } from './contracts/legal-command-contracts';
import type { LegalDocumentEntity } from './models/legal-document.model';

export const LEGAL_DOCUMENT_TYPES = [
  'terms_and_conditions',
  'privacy_policy',
  'ai_acceptable_use_policy',
] as const;
export type LegalDocumentType = (typeof LEGAL_DOCUMENT_TYPES)[number];

export const LEGAL_POLICY_ACTIVATION_COLLECTION = 'legal_policy_activation';
export const LEGAL_POLICY_ACTIVATION_ENABLED = 'LEGAL_POLICY_ACTIVATION_ENABLED';

type LegalPolicyBundle = {
  version: string;
  documentHashes: Record<LegalDocumentType, string>;
};

type LegalPolicyGeneration = { generation: number; bundleHash: string };
type LegalPolicyPointer = LegalPolicyGeneration & {
  _id: string;
  bundle: LegalPolicyBundle;
  acknowledgementFence?: string;
};

export function hashLegalContent(content: string): string {
  const canonical = `${content.replace(/\r\n/g, '\n').trim()}\n`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function hashLegalPolicyBundle(locale: string, bundle: LegalPolicyBundle): string {
  if (!bundle || typeof bundle.version !== 'string' || !bundle.version.trim() ||
      !bundle.documentHashes || Object.keys(bundle.documentHashes).length !== LEGAL_DOCUMENT_TYPES.length ||
      !LEGAL_DOCUMENT_TYPES.every((type) => typeof bundle.documentHashes[type] === 'string' &&
        /^[0-9a-f]{64}$/.test(bundle.documentHashes[type]))) {
    throw new ServiceUnavailableException('Legal policy bundle is invalid.');
  }
  const entries = LEGAL_DOCUMENT_TYPES.map((type) => [type, bundle.documentHashes[type]]);
  return createHash('sha256').update(JSON.stringify([locale, bundle.version, entries])).digest('hex');
}

function requirePresentation(locale: string, raw: unknown): LegalPolicyPresentation {
  if (raw === undefined) {
    throw new ServiceUnavailableException('Legal acceptance requires a presented policy bundle.');
  }
  const invalid = () => new BadRequestException('The presented legal policy bundle is invalid.');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const presentation = raw as LegalPolicyPresentation;
  if (Object.keys(raw).length !== 5 || presentation.locale !== locale ||
    !Number.isSafeInteger(presentation.generation) || presentation.generation <= 0 ||
    typeof presentation.bundleHash !== 'string') {
    throw invalid();
  }
  try {
    if (hashLegalPolicyBundle(locale, presentation) !== presentation.bundleHash) throw invalid();
  } catch {
    throw invalid();
  }
  return presentation;
}

/** The caller that authorizes a policy change is outside this owner-only store. */
export class LegalPolicyActivation {
  constructor(private readonly documents: Model<LegalDocumentEntity>) {}

  async readCurrent(locale: string, now: Date) {
    const current = await this.readPointer(locale);
    const documents = await this.resolveBundle(locale, current.bundle, now);
    const policyPresentation: LegalPolicyPresentation = {
      locale, generation: current.generation, bundleHash: current.bundleHash,
      version: current.bundle.version, documentHashes: current.bundle.documentHashes,
    };
    return { documents, policyPresentation };
  }

  async withCurrentPresentation(
    locale: string,
    raw: unknown,
    now: Date,
    write: (documents: LegalDocumentEntity[], session: ClientSession) => Promise<void>,
  ): Promise<void> {
    const presented = requirePresentation(locale, raw);
    const session = await this.documents.db.startSession();
    try {
      await session.withTransaction(async () => {
        // A real write to the activation row serializes acceptance with the operator's CAS.
        const pointer = await this.collection().findOneAndUpdate(
          { _id: locale, generation: presented.generation, bundleHash: presented.bundleHash },
          { $set: { acknowledgementFence: randomUUID() } },
          { session, returnDocument: 'after' },
        );
        if (!pointer) {
          throw new ConflictException({
            code: 'legal_policy_presentation_stale',
            message: 'The displayed legal policy changed. Reload before accepting.',
          });
        }
        if (hashLegalPolicyBundle(locale, pointer.bundle) !== pointer.bundleHash) {
          throw new ServiceUnavailableException('Active legal policy bundle is unavailable.');
        }
        await write(await this.resolveBundle(locale, pointer.bundle, now, session), session);
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' });
    } finally {
      await session.endSession();
    }
  }

  async compareAndSet(
    locale: string,
    expected: LegalPolicyGeneration,
    bundle: LegalPolicyBundle,
    now: Date,
  ): Promise<LegalPolicyGeneration> {
    const current = await this.readPointer(locale);
    if (current.generation !== expected.generation || current.bundleHash !== expected.bundleHash) {
      throw new ConflictException('The active legal policy generation changed.');
    }
    const bundleHash = hashLegalPolicyBundle(locale, bundle);
    await this.resolveBundle(locale, current.bundle, now);
    await this.resolveBundle(locale, bundle, now);
    const generation = bundleHash === current.bundleHash ? current.generation : current.generation + 1;
    if (!Number.isSafeInteger(generation)) {
      throw new ServiceUnavailableException('Legal policy generation is exhausted.');
    }
    const changed = await this.collection().updateOne(
      { _id: locale, generation: current.generation, bundleHash: current.bundleHash },
      { $set: { bundle, bundleHash, generation } },
      { writeConcern: { w: 'majority' } },
    );
    if (changed.matchedCount !== 1) throw new ConflictException('The active legal policy generation changed.');
    return { generation, bundleHash };
  }

  private collection() {
    const db = this.documents.db.db;
    if (!db) throw new ServiceUnavailableException('Legal policy owner database is unavailable.');
    return db.collection<LegalPolicyPointer>(LEGAL_POLICY_ACTIVATION_COLLECTION);
  }

  private async readPointer(locale: string): Promise<LegalPolicyPointer> {
    const current = await this.collection().findOne({ _id: locale }, {
      readConcern: { level: 'majority' },
      readPreference: 'primary',
    });
    if (!current || !Number.isSafeInteger(current.generation) || current.generation <= 0 ||
      hashLegalPolicyBundle(locale, current.bundle) !== current.bundleHash) {
      throw new ServiceUnavailableException('Active legal policy bundle is unavailable.');
    }
    return current;
  }

  private async resolveBundle(
    locale: string,
    bundle: LegalPolicyBundle,
    now: Date,
    session?: ClientSession,
  ): Promise<LegalDocumentEntity[]> {
    const query = this.documents.find({
      locale,
      version: bundle.version,
      documentType: { $in: [...LEGAL_DOCUMENT_TYPES] },
      requiredForProductAccess: true,
      effectiveDate: { $lte: now },
    }).lean();
    const rows = await (session ? query.session(session) : query.read('primary').readConcern('majority')).exec();
    if (rows.length !== LEGAL_DOCUMENT_TYPES.length) {
      throw new ServiceUnavailableException('Active legal policy documents are incomplete.');
    }
    return LEGAL_DOCUMENT_TYPES.map((type) => {
      const row = rows.find((document) => document.documentType === type);
      const expected = bundle.documentHashes[type];
      if (!row || row.documentHash !== expected || typeof row.content !== 'string' ||
          hashLegalContent(row.content) !== expected) {
        throw new ServiceUnavailableException('Active legal policy document hash changed.');
      }
      return row;
    });
  }
}

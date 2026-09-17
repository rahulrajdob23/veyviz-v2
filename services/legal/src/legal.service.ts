import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { createHash } from 'crypto';
import type { Model } from 'mongoose';
import { LegalAcceptanceEntity } from './models/legal-acceptance.model';
import { LegalDocumentEntity } from './models/legal-document.model';

export const LEGAL_DOCUMENT_TYPES = [
  'terms_and_conditions',
  'privacy_policy',
  'ai_acceptable_use_policy',
] as const;

export type LegalDocumentType = (typeof LEGAL_DOCUMENT_TYPES)[number];
export type PrincipalType = 'user' | 'client' | 'device';

type PrincipalInput = {
  tenantId?: string;
  principalType?: PrincipalType;
  principalId?: string;
  email?: string;
};

type AcceptInput = PrincipalInput & {
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
  sessionId?: string;
};

type AuditListInput = {
  tenantId?: string;
  principalId?: string;
  documentType?: string;
  documentVersion?: string;
  limit?: number;
};

const DEFAULT_LEGAL_VERSION = '2026-05-03';
const DEFAULT_EFFECTIVE_DATE = new Date('2026-05-03T00:00:00.000Z');

const DEFAULT_DOCUMENTS: Array<{
  documentType: LegalDocumentType;
  version: string;
  locale: string;
  title: string;
  content: string;
  effectiveDate: Date;
  requiredForProductAccess: boolean;
  active: boolean;
}> = [
  {
    documentType: 'terms_and_conditions',
    version: DEFAULT_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz End User Terms and Conditions',
    effectiveDate: DEFAULT_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content:
      'Veyviz End User Terms and Conditions\n\nUse Veyviz only for authorized business security, operations, and compliance purposes.',
  },
  {
    documentType: 'privacy_policy',
    version: DEFAULT_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz Privacy Policy',
    effectiveDate: DEFAULT_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content:
      'Veyviz Privacy Policy\n\nVeyviz may process account identifiers, tenant information, CCTV metadata, audit logs, and product telemetry.',
  },
  {
    documentType: 'ai_acceptable_use_policy',
    version: DEFAULT_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz AI and Surveillance Acceptable Use Policy',
    effectiveDate: DEFAULT_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content:
      'Veyviz AI and Surveillance Acceptable Use Policy\n\nUse AI analytics and surveillance features only for lawful and authorized purposes.',
  },
];

function normalizeString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeLocale(value?: string) {
  return value?.trim().toLowerCase() || 'en';
}

function isLegalDocumentType(value: string): value is LegalDocumentType {
  return (LEGAL_DOCUMENT_TYPES as readonly string[]).includes(value);
}

@Injectable()
export class LegalService {
  constructor(
    @InjectModel(LegalDocumentEntity.name)
    private readonly documentModel: Model<LegalDocumentEntity>,
    @InjectModel(LegalAcceptanceEntity.name)
    private readonly acceptanceModel: Model<LegalAcceptanceEntity>,
  ) {}

  hashLegalContent(content: string): string {
    const canonical = `${content.replace(/\r\n/g, '\n').trim()}\n`;
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  async getCurrentRequiredDocuments(locale = 'en', now = new Date()) {
    await this.ensureDefaultDocuments();
    const requestedLocale = normalizeLocale(locale);
    const docs = await this.findCurrentDocumentsForLocale(requestedLocale, now);
    return { data: docs.map((doc) => this.toDocumentSummary(doc)) };
  }

  async getUserAcceptanceStatus(input: PrincipalInput, locale = 'en', now = new Date()) {
    const principal = this.requirePrincipal(input);
    const current = await this.getCurrentRequiredDocuments(locale, now);
    const currentDocs = current.data;
    const acceptances = (await this.acceptanceModel
      .find({
        tenantId: principal.tenantId,
        principalType: principal.principalType,
        principalId: principal.principalId,
        documentType: { $in: currentDocs.map((doc) => doc.documentType) },
      })
      .sort({ acceptedAt: -1 })
      .lean()
      .exec()) as Array<LegalAcceptanceEntity & { acceptedAt?: Date }>;

    const acceptedByCurrentKey = new Map<string, LegalAcceptanceEntity & { acceptedAt?: Date }>();
    for (const row of acceptances) {
      acceptedByCurrentKey.set(
        this.acceptanceKey(row.documentType, row.documentVersion, row.documentHash),
        row,
      );
    }

    const acceptedDocuments: Array<{
      documentType: LegalDocumentType;
      documentVersion: string;
      documentHash: string;
      acceptedAt: string;
    }> = [];
    const missingDocuments: Array<{
      documentType: LegalDocumentType;
      version: string;
      title: string;
      documentHash: string;
      effectiveDate: string;
    }> = [];
    for (const doc of currentDocs) {
      const accepted = acceptedByCurrentKey.get(
        this.acceptanceKey(doc.documentType, doc.version, doc.documentHash),
      );
      if (accepted) {
        acceptedDocuments.push({
          documentType: doc.documentType,
          documentVersion: doc.version,
          documentHash: doc.documentHash,
          acceptedAt: this.toIsoString(accepted.acceptedAt),
        });
      } else {
        missingDocuments.push({
          documentType: doc.documentType,
          version: doc.version,
          title: doc.title,
          documentHash: doc.documentHash,
          effectiveDate: doc.effectiveDate,
        });
      }
    }

    return {
      productAccessAllowed: currentDocs.length > 0 && missingDocuments.length === 0,
      acceptedDocuments,
      missingDocuments,
      currentRequiredDocuments: currentDocs,
    };
  }

  async acceptRequiredDocuments(input: AcceptInput, locale = 'en', now = new Date()) {
    const principal = this.requirePrincipal(input);
    const current = await this.getCurrentRequiredDocuments(locale, now);

    await Promise.all(
      current.data.map((doc) =>
        this.acceptanceModel
          .updateOne(
            {
              tenantId: principal.tenantId,
              principalType: principal.principalType,
              principalId: principal.principalId,
              documentType: doc.documentType,
              documentVersion: doc.version,
              documentHash: doc.documentHash,
            },
            {
              $setOnInsert: {
                tenantId: principal.tenantId,
                principalType: principal.principalType,
                principalId: principal.principalId,
                email: normalizeString(input.email),
                documentType: doc.documentType,
                documentVersion: doc.version,
                documentHash: doc.documentHash,
                acceptedAt: now,
                ipAddress: normalizeString(input.ipAddress),
                userAgent: normalizeString(input.userAgent),
                requestId: normalizeString(input.requestId),
                sessionId: normalizeString(input.sessionId),
              },
            },
            { upsert: true },
          )
          .exec(),
      ),
    );

    return this.getUserAcceptanceStatus(principal, locale, now);
  }

  async listAcceptanceAudit(input: AuditListInput) {
    const tenantId = normalizeString(input.tenantId);
    if (!tenantId) throw new BadRequestException('tenantId is required');
    const query: Record<string, unknown> = { tenantId };
    const principalId = normalizeString(input.principalId);
    const documentType = normalizeString(input.documentType);
    const documentVersion = normalizeString(input.documentVersion);
    if (principalId) query.principalId = principalId;
    if (documentType) query.documentType = documentType;
    if (documentVersion) query.documentVersion = documentVersion;
    const limit = Number.isFinite(input.limit)
      ? Math.max(1, Math.min(500, Math.floor(input.limit as number)))
      : 100;

    const rows = (await this.acceptanceModel
      .find(query)
      .sort({ acceptedAt: -1 })
      .lean()
      .exec()) as Array<LegalAcceptanceEntity & { acceptedAt?: Date }>;

    return {
      data: rows.slice(0, limit).map((row) => ({
        tenantId: row.tenantId,
        principalType: row.principalType,
        principalId: row.principalId,
        email: row.email,
        documentType: row.documentType,
        documentVersion: row.documentVersion,
        documentHash: row.documentHash,
        acceptedAt: this.toIsoString(row.acceptedAt),
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        requestId: row.requestId,
        sessionId: row.sessionId,
      })),
    };
  }

  /**
   * `legal.tenant.purge` — owned collections are `legalDocuments` and `legalAcceptances`
   * (`TENANT_PURGE_OWNED_COLLECTIONS.legal`).
   *
   * `legalDocuments` IS REPORTED AS A HARD ZERO, NEVER QUERIED. `LegalDocumentEntity` carries no
   * `tenantId` at all — it is the global three-document catalogue (terms, privacy policy, AI
   * acceptable-use policy) every tenant accepts the same rows of. There is nothing tenant-owned to
   * delete there; a `deleteMany({tenantId})` against it would happen to match zero today only
   * because the field doesn't exist, which is exactly the shape of filter that silently deletes
   * everything if the field is ever added. Hardcoding the zero makes that impossible.
   *
   * `legalAcceptances` IS THE ONLY TENANT-SCOPED DATA THIS SERVICE OWNS, deleted by an exact
   * `{tenantId}` match on the indexed field (`legal-acceptance.model.ts`).
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const tenant = normalizeString(tenantId);
    if (!tenant) return { ok: false, reason: 'legal_purge_tenant_id_required' };
    try {
      const result = await this.acceptanceModel.deleteMany({ tenantId: tenant }).exec();
      return {
        ok: true,
        deleted: {
          legalDocuments: 0,
          legalAcceptances: result?.deletedCount ?? 0,
        },
      };
    } catch {
      return { ok: false, reason: 'legal_purge_store_unavailable' };
    }
  }

  private async ensureDefaultDocuments() {
    await Promise.all(
      DEFAULT_DOCUMENTS.map((doc) => {
        const documentHash = this.hashLegalContent(doc.content);
        return this.documentModel
          .updateOne(
            { documentType: doc.documentType, version: doc.version, locale: doc.locale },
            {
              $setOnInsert: {
                documentType: doc.documentType,
                version: doc.version,
                locale: doc.locale,
              },
              $set: {
                title: doc.title,
                content: doc.content,
                documentHash,
                effectiveDate: doc.effectiveDate,
                requiredForProductAccess: doc.requiredForProductAccess,
                active: doc.active,
              },
            },
            { upsert: true },
          )
          .exec();
      }),
    );
  }

  private async findCurrentDocumentsForLocale(locale: string, now: Date) {
    const rows = (await this.documentModel
      .find({
        locale,
        active: true,
        requiredForProductAccess: true,
        effectiveDate: { $lte: now },
      })
      .sort({ effectiveDate: -1, version: -1, documentType: 1 })
      .lean()
      .exec()) as Array<LegalDocumentEntity>;
    const byType = new Map<LegalDocumentType, LegalDocumentEntity>();
    for (const row of rows) {
      if (isLegalDocumentType(row.documentType) && !byType.has(row.documentType)) {
        byType.set(row.documentType, row);
      }
    }
    return LEGAL_DOCUMENT_TYPES.flatMap((type) => {
      const doc = byType.get(type);
      return doc ? [doc] : [];
    });
  }

  private toDocumentSummary(doc: LegalDocumentEntity) {
    if (!isLegalDocumentType(doc.documentType)) {
      throw new BadRequestException('unknown legal document type');
    }
    return {
      documentType: doc.documentType,
      version: doc.version,
      locale: doc.locale,
      title: doc.title,
      content: doc.content,
      documentHash: doc.documentHash,
      effectiveDate: this.toIsoString(doc.effectiveDate),
      requiredForProductAccess: Boolean(doc.requiredForProductAccess),
    };
  }

  private requirePrincipal(input: PrincipalInput) {
    const tenantId = normalizeString(input.tenantId);
    const principalId = normalizeString(input.principalId);
    const principalType = input.principalType ?? 'user';
    if (!tenantId) throw new BadRequestException('tenantId is required');
    if (!principalId) throw new BadRequestException('principalId is required');
    return { tenantId, principalType, principalId };
  }

  private acceptanceKey(documentType: string, version: string, hash: string) {
    return `${documentType}:${version}:${hash}`;
  }

  private toIsoString(value: unknown): string {
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'string' && value.trim()) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value : date.toISOString();
    }
    return new Date(0).toISOString();
  }
}

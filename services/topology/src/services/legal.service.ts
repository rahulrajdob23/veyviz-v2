import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import type { Model } from 'mongoose';
import { LegalAcceptanceEntity } from '../models/legal-acceptance.model';
import { LegalDocumentEntity } from '../models/legal-document.model';

export const LEGAL_DOCUMENT_TYPES = [
  'terms_and_conditions',
  'privacy_policy',
  'ai_acceptable_use_policy',
] as const;

export const LEGAL_SERVICE_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
] as const;

export const LEGAL_SERVICE_OWNERSHIP = {
  currentOwner: 'topology-service',
  targetOwner: 'legal-service',
  policyAuditDependency: 'policy-audit-service',
  commands: LEGAL_SERVICE_COMMANDS,
  dataModels: ['LegalDocumentEntity', 'LegalAcceptanceEntity'],
  behaviorContract:
    'Current required legal document lookup, acceptance status, acceptance writes, and acceptance audit listing remain unchanged while ownership is made separable.',
} as const;

export type LegalDocumentType = (typeof LEGAL_DOCUMENT_TYPES)[number];
export type LegalServiceCommand = (typeof LEGAL_SERVICE_COMMANDS)[number];
export type PrincipalType = 'user' | 'client' | 'device';

export type LegalDocumentSummary = {
  documentType: LegalDocumentType;
  version: string;
  locale: string;
  title: string;
  content: string;
  documentHash: string;
  effectiveDate: string;
  requiredForProductAccess: boolean;
};

export type LegalAcceptanceStatus = {
  productAccessAllowed: boolean;
  acceptedDocuments: Array<{
    documentType: LegalDocumentType;
    documentVersion: string;
    documentHash: string;
    acceptedAt: string;
  }>;
  missingDocuments: Array<{
    documentType: LegalDocumentType;
    version: string;
    title: string;
    documentHash: string;
    effectiveDate: string;
  }>;
  currentRequiredDocuments: LegalDocumentSummary[];
};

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
    content: [
      'Veyviz End User Terms and Conditions',
      '',
      'Legal placeholders: [LEGAL_COMPANY_NAME], [LEGAL_EMAIL], [SUPPORT_EMAIL], [REGISTERED_ADDRESS], [JURISDICTION], [DISPUTE_FORUM].',
      '',
      'You may use Veyviz only for authorized business security, operations, and compliance purposes on systems and locations where you have permission.',
      'You are responsible for configuring tenants, users, cameras, alerts, exports, and integrations in a lawful and appropriate way.',
      'You must not use Veyviz to harass, discriminate, surveil people without authority, bypass access controls, or process footage or analytics for unlawful purposes.',
      'AI analytics, alerts, LPR results, watchlist matches, and other generated outputs may be inaccurate or incomplete. Verify important outputs before taking action.',
      'You must protect account credentials, session devices, exported evidence, recordings, reports, and audit records from unauthorized access.',
      'Veyviz may log security events, user activity, configuration changes, acceptance records, and product telemetry needed to operate and secure the service.',
      'This template is not final legal advice. [LEGAL_COMPANY_NAME] should review and replace placeholders before production contract use.',
    ].join('\n'),
  },
  {
    documentType: 'privacy_policy',
    version: DEFAULT_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz Privacy Policy',
    effectiveDate: DEFAULT_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content: [
      'Veyviz Privacy Policy',
      '',
      'Privacy placeholders: [LEGAL_COMPANY_NAME], [PRIVACY_EMAIL], [SUPPORT_EMAIL], [REGISTERED_ADDRESS], [JURISDICTION].',
      '',
      'Veyviz may process account identifiers, tenant information, CCTV metadata, recordings references, AI analytics results, alerts, watchlist data, LPR or vehicle data, exports, reports, and security audit logs.',
      'Processing is intended for authorized business security, operations, incident response, compliance, support, and service reliability.',
      'Administrators are responsible for tenant configuration, user access, retention settings, lawful basis, notices, and permissions required for their environment.',
      'Access to personal data should be limited to authorized users with a business need and reviewed regularly through IAM and audit controls.',
      'Do not upload or configure data sources that your organization is not allowed to process.',
      'Use [PRIVACY_EMAIL] for privacy requests and [SUPPORT_EMAIL] for product support once these placeholders are replaced.',
      'This template is informational scaffolding and must be reviewed by qualified counsel before production use.',
    ].join('\n'),
  },
  {
    documentType: 'ai_acceptable_use_policy',
    version: DEFAULT_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz AI and Surveillance Acceptable Use Policy',
    effectiveDate: DEFAULT_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content: [
      'Veyviz AI and Surveillance Acceptable Use Policy',
      '',
      'Company placeholders: [LEGAL_COMPANY_NAME], [LEGAL_EMAIL], [SUPPORT_EMAIL], [JURISDICTION].',
      '',
      'Use AI analytics, surveillance features, alerts, watchlists, LPR, recordings, and reports only for lawful and authorized business purposes.',
      'Do not use Veyviz for unlawful tracking, stalking, discriminatory profiling, biometric identification beyond authorized policy, or any purpose prohibited by applicable law.',
      'AI outputs are probabilistic. Alerts, detections, classifications, and vehicle or watchlist matches must be reviewed by trained personnel before critical action.',
      'Keep human oversight for security, access, employment, disciplinary, law enforcement, or other high-impact actions.',
      'Configure watchlists, alert thresholds, zones, exports, retention, and access control to minimize unnecessary collection and disclosure.',
      'Report suspected misuse, unauthorized access, or inaccurate high-impact outputs to [SUPPORT_EMAIL] or [LEGAL_EMAIL].',
      'This template is not legal advice and must be reviewed for your company policies and local law.',
    ].join('\n'),
  },
];

function normalizeString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeLocale(value?: string) {
  const locale = value?.trim().toLowerCase();
  return locale || 'en';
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
    let docs = await this.findCurrentDocumentsForLocale(requestedLocale, now);
    if (requestedLocale !== 'en') {
      const byType = new Map<LegalDocumentType, LegalDocumentEntity>();
      for (const doc of docs) {
        if (isLegalDocumentType(doc.documentType)) {
          byType.set(doc.documentType, doc);
        }
      }
      if (byType.size < LEGAL_DOCUMENT_TYPES.length) {
        const fallbackDocs = await this.findCurrentDocumentsForLocale('en', now);
        for (const doc of fallbackDocs) {
          if (isLegalDocumentType(doc.documentType) && !byType.has(doc.documentType)) {
            byType.set(doc.documentType, doc);
          }
        }
        docs = LEGAL_DOCUMENT_TYPES.flatMap((type) => {
          const doc = byType.get(type);
          return doc ? [doc] : [];
        });
      }
    }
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
      const key = this.acceptanceKey(row.documentType, row.documentVersion, row.documentHash);
      if (!acceptedByCurrentKey.has(key)) {
        acceptedByCurrentKey.set(key, row);
      }
    }

    const acceptedDocuments: LegalAcceptanceStatus['acceptedDocuments'] = [];
    const missingDocuments: LegalAcceptanceStatus['missingDocuments'] = [];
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
    const acceptedAt = now;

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
                acceptedAt,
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

  async hasAcceptedAllRequiredDocuments(input: PrincipalInput, locale = 'en') {
    const status = await this.getUserAcceptanceStatus(input, locale);
    return status.productAccessAllowed;
  }

  async listAcceptanceAudit(input: AuditListInput) {
    const tenantId = normalizeString(input.tenantId);
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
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
      .exec()) as Array<LegalAcceptanceEntity & { acceptedAt?: Date; createdAt?: Date }>;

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

  private async ensureDefaultDocuments() {
    await Promise.all(
      DEFAULT_DOCUMENTS.map((doc) => {
        const documentHash = this.hashLegalContent(doc.content);
        const query = {
          documentType: doc.documentType,
          version: doc.version,
          locale: doc.locale,
        };
        const update = {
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
        };
        return this.documentModel
          .updateOne(query, update, { upsert: true })
          .exec()
          .catch((error) => {
            if (!this.isDuplicateKeyError(error)) {
              throw error;
            }
            return this.documentModel.updateOne(query, { $set: update.$set }).exec();
          });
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
      .exec()) as Array<LegalDocumentEntity & { createdAt?: Date; updatedAt?: Date }>;
    const byType = new Map<LegalDocumentType, LegalDocumentEntity>();
    for (const row of rows) {
      if (!isLegalDocumentType(row.documentType)) {
        continue;
      }
      if (!byType.has(row.documentType)) {
        byType.set(row.documentType, row);
      }
    }
    return LEGAL_DOCUMENT_TYPES.flatMap((type) => {
      const doc = byType.get(type);
      return doc ? [doc] : [];
    });
  }

  private toDocumentSummary(doc: LegalDocumentEntity): LegalDocumentSummary {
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
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    if (!principalId) {
      throw new BadRequestException('principalId is required');
    }
    return {
      tenantId,
      principalType,
      principalId,
    };
  }

  private acceptanceKey(documentType: string, version: string, hash: string) {
    return `${documentType}:${version}:${hash}`;
  }

  private toIsoString(value: unknown): string {
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (typeof value === 'string' && value.trim()) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value : date.toISOString();
    }
    return new Date(0).toISOString();
  }

  private isDuplicateKeyError(error: unknown) {
    return Boolean(
      error && typeof error === 'object' && (error as { code?: unknown }).code === 11000,
    );
  }
}

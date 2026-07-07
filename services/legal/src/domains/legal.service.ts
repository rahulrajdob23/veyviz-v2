import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { LegalPg } from '../persistence/legal-pg';
import {
  LEGAL_DOCUMENT_TYPES,
  type AcceptInput,
  type AuditListInput,
  type LegalAcceptanceStatus,
  type LegalDocumentSummary,
  type LegalDocumentType,
  type PrincipalInput,
} from './legal.types';

type LegalDocumentRow = {
  document_type: string;
  version: string;
  locale: string;
  title: string;
  content: string;
  document_hash: string;
  effective_date: Date | string;
  required_for_product_access: boolean;
};

type LegalAcceptanceRow = {
  tenant_id: string;
  principal_type: 'user' | 'client' | 'device';
  principal_id: string;
  email?: string | null;
  document_type: string;
  document_version: string;
  document_hash: string;
  accepted_at: Date | string;
  ip_address?: string | null;
  user_agent?: string | null;
  request_id?: string | null;
  session_id?: string | null;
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

@Injectable()
export class LegalDomainService {
  constructor(private readonly pg: LegalPg) {}

  hashLegalContent(content: string): string {
    const canonical = `${content.replace(/\r\n/g, '\n').trim()}\n`;
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  async getCurrentRequiredDocuments(locale = 'en', now = new Date()) {
    await this.ensureDefaultDocuments();
    const requestedLocale = normalizeLocale(locale);
    let docs = await this.findCurrentDocumentsForLocale(requestedLocale, now);
    if (requestedLocale !== 'en' && docs.length < LEGAL_DOCUMENT_TYPES.length) {
      const existing = new Map(docs.map((doc) => [doc.document_type, doc]));
      const fallbackDocs = await this.findCurrentDocumentsForLocale('en', now);
      for (const doc of fallbackDocs) {
        if (!existing.has(doc.document_type)) {
          existing.set(doc.document_type, doc);
        }
      }
      docs = LEGAL_DOCUMENT_TYPES.flatMap((type) => {
        const doc = existing.get(type);
        return doc ? [doc] : [];
      });
    }
    return { data: docs.map((doc) => this.toDocumentSummary(doc)) };
  }

  async getUserAcceptanceStatus(
    input: PrincipalInput,
    locale = 'en',
    now = new Date(),
  ): Promise<LegalAcceptanceStatus> {
    const principal = this.requirePrincipal(input);
    const current = await this.getCurrentRequiredDocuments(locale, now);
    const currentDocs = current.data;
    const rows = await this.pg.query<LegalAcceptanceRow>(
      `
      SELECT tenant_id, principal_type, principal_id, email, document_type,
             document_version, document_hash, accepted_at, ip_address, user_agent,
             request_id, session_id
      FROM legal_acceptances
      WHERE tenant_id = $1
        AND principal_type = $2
        AND principal_id = $3
        AND document_type = ANY($4)
      ORDER BY accepted_at DESC
      `,
      [
        principal.tenantId,
        principal.principalType,
        principal.principalId,
        currentDocs.map((doc) => doc.documentType),
      ],
    );

    const acceptedByCurrentKey = new Map<string, LegalAcceptanceRow>();
    for (const row of rows.rows) {
      const key = this.acceptanceKey(row.document_type, row.document_version, row.document_hash);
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
          acceptedAt: this.toIsoString(accepted.accepted_at),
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
    await this.pg.withTransaction(async (client) => {
      for (const doc of current.data) {
        await client.query(
          `
          INSERT INTO legal_acceptances (
            tenant_id, principal_type, principal_id, email, document_type,
            document_version, document_hash, accepted_at, ip_address, user_agent,
            request_id, session_id
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
          ON CONFLICT (
            tenant_id, principal_type, principal_id, document_type,
            document_version, document_hash
          ) DO NOTHING
          `,
          [
            principal.tenantId,
            principal.principalType,
            principal.principalId,
            normalizeString(input.email),
            doc.documentType,
            doc.version,
            doc.documentHash,
            now,
            normalizeString(input.ipAddress),
            normalizeString(input.userAgent),
            normalizeString(input.requestId),
            normalizeString(input.sessionId),
          ],
        );
      }
    });
    return this.getUserAcceptanceStatus(principal, locale, now);
  }

  async listAcceptanceAudit(input: AuditListInput) {
    const tenantId = normalizeString(input.tenantId);
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    const conditions = ['tenant_id = $1'];
    const params: unknown[] = [tenantId];
    for (const [column, value] of [
      ['principal_id', normalizeString(input.principalId)],
      ['document_type', normalizeString(input.documentType)],
      ['document_version', normalizeString(input.documentVersion)],
    ] as const) {
      if (value) {
        params.push(value);
        conditions.push(`${column} = $${params.length}`);
      }
    }
    const limit = Number.isFinite(input.limit)
      ? Math.max(1, Math.min(500, Math.floor(input.limit as number)))
      : 100;
    params.push(limit);
    const rows = await this.pg.query<LegalAcceptanceRow>(
      `
      SELECT tenant_id, principal_type, principal_id, email, document_type,
             document_version, document_hash, accepted_at, ip_address, user_agent,
             request_id, session_id
      FROM legal_acceptances
      WHERE ${conditions.join(' AND ')}
      ORDER BY accepted_at DESC
      LIMIT $${params.length}
      `,
      params,
    );
    return {
      data: rows.rows.map((row) => ({
        tenantId: row.tenant_id,
        principalType: row.principal_type,
        principalId: row.principal_id,
        email: row.email ?? undefined,
        documentType: row.document_type,
        documentVersion: row.document_version,
        documentHash: row.document_hash,
        acceptedAt: this.toIsoString(row.accepted_at),
        ipAddress: row.ip_address ?? undefined,
        userAgent: row.user_agent ?? undefined,
        requestId: row.request_id ?? undefined,
        sessionId: row.session_id ?? undefined,
      })),
    };
  }

  private async ensureDefaultDocuments() {
    await this.pg.withTransaction(async (client) => {
      for (const doc of DEFAULT_DOCUMENTS) {
        await this.upsertDefaultDocument(client, doc);
      }
    });
  }

  private async upsertDefaultDocument(client: PoolClient, doc: (typeof DEFAULT_DOCUMENTS)[number]) {
    await client.query(
      `
      INSERT INTO legal_documents (
        document_type, version, locale, title, content, document_hash,
        effective_date, required_for_product_access, active, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
      ON CONFLICT(document_type, version, locale)
      DO UPDATE SET
        title = EXCLUDED.title,
        content = EXCLUDED.content,
        document_hash = EXCLUDED.document_hash,
        effective_date = EXCLUDED.effective_date,
        required_for_product_access = EXCLUDED.required_for_product_access,
        active = EXCLUDED.active,
        updated_at = NOW()
      `,
      [
        doc.documentType,
        doc.version,
        doc.locale,
        doc.title,
        doc.content,
        this.hashLegalContent(doc.content),
        doc.effectiveDate,
        doc.requiredForProductAccess,
        doc.active,
      ],
    );
  }

  private async findCurrentDocumentsForLocale(locale: string, now: Date) {
    const rows = await this.pg.query<LegalDocumentRow>(
      `
      SELECT DISTINCT ON (document_type)
             document_type, version, locale, title, content, document_hash,
             effective_date, required_for_product_access
      FROM legal_documents
      WHERE locale = $1
        AND active = TRUE
        AND required_for_product_access = TRUE
        AND effective_date <= $2
      ORDER BY document_type, effective_date DESC, version DESC
      `,
      [locale, now],
    );
    const byType = new Map<LegalDocumentType, LegalDocumentRow>();
    for (const row of rows.rows) {
      if (isLegalDocumentType(row.document_type)) {
        byType.set(row.document_type, row);
      }
    }
    return LEGAL_DOCUMENT_TYPES.flatMap((type) => {
      const row = byType.get(type);
      return row ? [row] : [];
    });
  }

  private toDocumentSummary(row: LegalDocumentRow): LegalDocumentSummary {
    if (!isLegalDocumentType(row.document_type)) {
      throw new BadRequestException('unknown legal document type');
    }
    return {
      documentType: row.document_type,
      version: row.version,
      locale: row.locale,
      title: row.title,
      content: row.content,
      documentHash: row.document_hash,
      effectiveDate: this.toIsoString(row.effective_date),
      requiredForProductAccess: Boolean(row.required_for_product_access),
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

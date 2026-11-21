import { BadRequestException, ConflictException, Inject, Injectable, Optional, ServiceUnavailableException, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { ClientSession, Model } from 'mongoose';
import { LegalAcceptanceEntity } from './models/legal-acceptance.model';
import { LegalDocumentEntity } from './models/legal-document.model';
import { hashLegalContent, hashLegalPolicyBundle, LEGAL_DOCUMENT_TYPES, LegalPolicyActivation, type LegalDocumentType } from './legal-policy-activation';
export { LEGAL_DOCUMENT_TYPES, type LegalDocumentType } from './legal-policy-activation';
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
  policyPresentation?: unknown;
};

type AuditListInput = {
  tenantId?: string;
  principalId?: string;
  documentType?: string;
  documentVersion?: string;
  limit?: number;
};

const LEGACY_LEGAL_VERSION = '2026-05-03';
const LEGACY_EFFECTIVE_DATE = new Date('2026-05-03T00:00:00.000Z');

const LEGACY_DOCUMENTS: Array<{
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
    version: LEGACY_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz End User Terms and Conditions',
    effectiveDate: LEGACY_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content:
      'Veyviz End User Terms and Conditions\n\nUse Veyviz only for authorized business security, operations, and compliance purposes.',
  },
  {
    documentType: 'privacy_policy',
    version: LEGACY_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz Privacy Policy',
    effectiveDate: LEGACY_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content:
      'Veyviz Privacy Policy\n\nVeyviz may process account identifiers, tenant information, CCTV metadata, audit logs, and product telemetry.',
  },
  {
    documentType: 'ai_acceptable_use_policy',
    version: LEGACY_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz AI and Surveillance Acceptable Use Policy',
    effectiveDate: LEGACY_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: true,
    content:
      'Veyviz AI and Surveillance Acceptable Use Policy\n\nUse AI analytics and surveillance features only for lawful and authorized purposes.',
  },
];

const REVISED_LEGAL_VERSION = '2026-11-18';
const REVISED_EFFECTIVE_DATE = new Date('2026-11-18T00:00:00.000Z');

const REVISED_DOCUMENTS: Array<{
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
    version: REVISED_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz End User Terms and Conditions',
    effectiveDate: REVISED_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: false,
    content: `VEYVIZ END USER TERMS AND CONDITIONS
Effective date: 18 November 2026

1. Who these terms cover
These terms govern your individual access to and use of Veyviz as a customer-authorized user. Use the service only after your organization has authorized your account and the relevant site, purpose, and features. These terms do not make you a signatory to your organization's customer agreement, authorize you to change it, or provide consent on behalf of anyone whose information is captured.

Your organization's signed agreement with Quadbridge, including its written pilot scope, controls the services provided to that organization. If that agreement conflicts with these individual-use terms on customer scope, retention, support, or other negotiated service obligations, the signed agreement controls for that customer.

2. Use only your assigned access
Use Veyviz only for the business security, operations, and compliance purposes approved by your organization. Access only the tenants, sites, cameras, records, and functions assigned to your account. A feature appearing in the application does not authorize its use. Follow your organization's instructions and applicable law.

Do not share accounts or credentials, bypass access controls, use another person's account, access another tenant's information, or export, copy, or disclose footage or records unless your organization has authorized it. Do not interfere with the service, its security controls, or other users' access.

3. Your organization's monitoring responsibilities
Your organization determines why and where its cameras are used, which features are enabled, who may access the results, and how long its data is kept, subject to its agreement with Quadbridge and applicable law. Your organization is responsible for camera placement, required notices and permissions, and onsite response arrangements. If you are unsure whether a camera, search, or action is authorized, stop and ask your organization administrator.

4. AI results and safety
AI detections, counts, matches, descriptions, and alerts are estimates. They can be inaccurate, incomplete, delayed, or unavailable because of camera angle, lighting, obstruction, network conditions, configuration, or other factors. Check the source evidence and relevant facts before taking a consequential action, including denying access, accusing or disciplining a person, or referring a matter to law enforcement. An AI result alone does not establish identity, intent, or wrongdoing.

Veyviz is an operational support tool. It does not guarantee detection or prevention of crime, injury, loss, or every security event, and it is not a substitute for trained staff, emergency response, or independent safety systems. Follow your organization's manual fallback and emergency procedures.

5. Prohibited use
Do not use Veyviz for unlawful surveillance, stalking, harassment, discriminatory targeting, surveillance of toilets or changing rooms, unauthorized watchlists, weapon targeting, or tracking people outside the approved sites and purposes. Do not use face, vehicle, or other identity-related features unless your organization has separately authorized that use in writing and configured it for the approved purpose.

6. Customer data and service operation
Customer footage, records, and outputs remain subject to the rights of your organization and other people. Quadbridge processes customer data to provide, secure, and support the services under the applicable customer agreement. Unless a signed agreement expressly provides otherwise, identifiable customer footage is not used to train general-purpose AI models or for unrelated commercial purposes.

Quadbridge and its licensors retain their rights in the Veyviz software, models, and service. You receive access only for your assigned work and may not copy, reverse engineer, resell, or redistribute the service except where applicable law gives you a right that cannot be restricted.

7. Reporting and access changes
Promptly report suspected misuse, compromised credentials, incorrect associations, or security concerns to your organization administrator and through the support contact provided for your Veyviz service. Your organization may change or revoke your access. Quadbridge may restrict affected access where permitted by the customer agreement to address a material security risk or unlawful use.

8. Acceptance and updates
By accepting these terms in Veyviz, you accept them for your own use of the application. This acceptance is separate from the signature or acceptance of a customer agreement by an authorized representative of your organization. Updated versions may be presented for acceptance before continued product access.`,
  },
  {
    documentType: 'privacy_policy',
    version: REVISED_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz Privacy Policy',
    effectiveDate: REVISED_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: false,
    content: `VEYVIZ PRIVACY POLICY
Effective date: 18 November 2026

1. About this policy
Quadbridge Private Limited provides Veyviz, a platform used by customer organizations to manage camera feeds, analytics, alerts, and related operational records. This policy explains information handled through the application. A customer's signed agreement and deployment instructions determine the customer-specific features, purposes, recipients, and retention periods.

2. Who decides how information is used
For camera footage and related site records, the customer organization normally decides the monitoring purpose and instructs Quadbridge to process the information to provide the agreed service. The customer is responsible for its site notices, permissions, camera placement, authorized users, and response to requests about monitoring at its premises. Quadbridge assists the customer as stated in the customer agreement and applicable law.

Quadbridge separately handles information needed to administer user accounts, communicate about the service, provide support, and protect the platform. The parties' roles for any particular information depend on the purpose and applicable agreement and law.

3. Information that may be processed
Depending on the customer's configuration and use, Veyviz may process:
- user account details, such as name, email address, organization, role, and access history;
- tenant, site, camera, connector, and device identifiers, configuration, status, and operational telemetry;
- live video frames and, only when specifically enabled, audio, recordings, still images, or event snippets;
- timestamps, camera or site identifiers, detections, counts, tracks, event descriptions, alerts, and related review notes;
- user-submitted images, search terms, prompts, reports, exports, and support information; and
- face-related data, vehicle registration details, or visitor information only where the customer has separately enabled and authorized the relevant feature.

Live analysis may process personal information even when the video is not recorded. A detection, track, image, or identifier can remain personal information if it can be linked to a person.

4. Why information is used
Information is used to provide the customer-configured service, display or deliver alerts, support authorized review and reporting, maintain and secure Veyviz, troubleshoot problems, and meet applicable legal obligations. Quadbridge does not sell customer footage. Unless a signed customer agreement expressly provides otherwise, identifiable customer footage is not used to train general-purpose AI models or for unrelated commercial purposes.

5. Access and sharing
Customer data is available to the customer's authorized users according to the access controls selected by that customer. Quadbridge may process information through service providers needed to host, operate, secure, or support Veyviz, under the applicable agreements. Information may also be disclosed when required by law or a binding legal request. The applicable customer agreement or service schedule provides the deployment-specific provider and location details.

6. Retention and deletion
Retention depends on the information category, the customer's signed agreement, the deployment instructions, and the configured service. The customer agreement controls any customer-specific period. Live buffers, event snippets, recordings, account records, and security logs may have different retention periods. A copy, export, or later review does not by itself change the period agreed for the source record.

Quadbridge returns or deletes customer information as provided in the applicable agreement, subject to legal requirements and any valid restricted preservation. Data downloaded to customer-managed devices or shared with recipients outside Veyviz is controlled by the customer or recipient. Contact the customer organization about its local recorders and external copies.

7. Privacy questions and requests
If you are a staff user, contact your organization administrator about your account permissions. If your information was captured at a customer's site, contact that organization using the privacy contact shown in its site notice; the customer directs requests about that monitoring and Quadbridge assists as agreed and required by law. For questions about Quadbridge's handling of Veyviz account or service information, contact the privacy contact in your customer agreement or email ops@quadbridge.in.

8. Security and changes
Quadbridge applies safeguards to information it handles as described in the customer agreement and applicable law. No internet service can be guaranteed completely secure or continuously available. We may update this policy when the service or applicable requirements change. A material update may be presented to application users for acknowledgment before continued product access.`,
  },
  {
    documentType: 'ai_acceptable_use_policy',
    version: REVISED_LEGAL_VERSION,
    locale: 'en',
    title: 'Veyviz AI and Surveillance Acceptable Use Policy',
    effectiveDate: REVISED_EFFECTIVE_DATE,
    requiredForProductAccess: true,
    active: false,
    content: `VEYVIZ AI AND SURVEILLANCE ACCEPTABLE USE POLICY
Effective date: 18 November 2026

1. Use only within an approved scope
Use camera, analytics, search, alert, and reporting features only for the site, purpose, people, and period authorized by the customer organization and its signed agreement with Quadbridge. A feature being visible or technically available does not authorize its use. Do not enable or use a new feature or purpose without the required written customer approval and configuration.

2. Notice, authority, and data minimization
The customer organization is responsible for deciding whether monitoring is lawful, providing notices, obtaining any required permissions, selecting authorized users, and limiting cameras and analytics to the approved purpose. Configure cameras to avoid areas where people reasonably expect privacy. Do not collect or retain more footage or personal information than the approved use requires.

3. Sensitive and identity-related features
Audio recording, facial recognition, identity verification, face or photo search, watchlists, license-plate recognition, cross-camera tracking, and automated actions require separate written authorization for the specific customer use and must follow the applicable customer agreement. Use only reference data the customer is authorized to provide, and only for the approved purpose and retention period. These features are not included in a customer's scope unless expressly included in its signed agreement or approved in a written amendment.

4. Human review and AI limitations
AI results can be wrong, incomplete, delayed, or unavailable. A trained person must review relevant source evidence and context before a consequential decision, including denying access, accusing or disciplining a person, or referring a matter to law enforcement. Do not treat a score, match, count, or generated description alone as proof of identity, intent, or wrongdoing. Correct a false association and notify people who relied on it where appropriate.

5. Prohibited use
Do not use Veyviz for stalking, harassment, unlawful discrimination, intimate-area surveillance, unauthorized watchlists, weapon targeting, or tracking outside approved sites and purposes. Do not use surveillance to target people based on protected or sensitive traits, or to create an unauthorized identity database. Do not bypass permissions, share credentials, export records to unauthorized recipients, or interfere with safeguards.

6. Safety, incidents, and enforcement
Veyviz does not replace trained supervision, emergency services, or independent safety systems. Follow the customer's manual fallback and incident procedures, especially where health or physical safety is involved. Report suspected misuse, an incorrect match, unauthorized access, or a privacy concern to the customer administrator and the support contact for the service. Quadbridge or the customer may suspend affected access where permitted by the signed agreement and applicable law while the issue is addressed.

7. Relationship to the customer agreement
This policy governs acceptable use by individual application users. It does not expand the features purchased or approved for a customer. The signed customer agreement and its written scope control if they conflict with this policy for that customer's deployment.`,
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
export class LegalService implements OnModuleInit {
  constructor(
    @InjectModel(LegalDocumentEntity.name)
    private readonly documentModel: Model<LegalDocumentEntity>,
    @InjectModel(LegalAcceptanceEntity.name)
    private readonly acceptanceModel: Model<LegalAcceptanceEntity>,
    @Optional()
    @Inject(LegalPolicyActivation)
    private readonly policyActivation?: LegalPolicyActivation,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.policyActivation?.readCurrent('en', new Date());
  }

  hashLegalContent(content: string): string {
    return hashLegalContent(content);
  }

  /** An approved owner can prepare exact inactive rows before its separate generation CAS. */
  async prepareRevisedPolicyBundle(expectedBundleHash: string) {
    if (!this.policyActivation) throw new ServiceUnavailableException('Legal policy preparation is unavailable.');
    const locale = 'en';
    const documents = REVISED_DOCUMENTS.map((doc) => ({ ...doc, documentHash: this.hashLegalContent(doc.content) }));
    const bundle = {
      version: REVISED_LEGAL_VERSION,
      documentHashes: Object.fromEntries(documents.map((doc) => [doc.documentType, doc.documentHash])) as
        Record<LegalDocumentType, string>,
    };
    if (hashLegalPolicyBundle(locale, bundle) !== expectedBundleHash) {
      throw new ConflictException('The approved Legal policy bundle hash does not match the compiled documents.');
    }
    for (const doc of documents) {
      const key = { documentType: doc.documentType, version: doc.version, locale };
      await this.documentModel.updateOne(key, { $setOnInsert: doc }, { upsert: true, timestamps: false }).exec();
      const row = await this.documentModel.findOne(key).lean().exec();
      if (!row || row.active !== false || row.requiredForProductAccess !== true ||
          row.title !== doc.title || row.content !== doc.content || row.documentHash !== doc.documentHash ||
          row.effectiveDate?.getTime() !== doc.effectiveDate.getTime()) {
        throw new ConflictException('The prepared Legal policy row differs from the approved inactive document.');
      }
    }
    return bundle;
  }

  async getCurrentRequiredDocuments(locale = 'en', now = new Date()) {
    const requestedLocale = normalizeLocale(locale);
    if (this.policyActivation) {
      const { documents, policyPresentation } = await this.policyActivation.readCurrent(requestedLocale, now);
      return { data: documents.map((doc) => this.toDocumentSummary(doc)), policyPresentation };
    }
    await this.ensureDefaultDocuments();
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
      ...(current.policyPresentation ? { policyPresentation: current.policyPresentation } : {}),
    };
  }

  async acceptRequiredDocuments(input: AcceptInput, locale = 'en', now = new Date()) {
    const principal = this.requirePrincipal(input);
    const acknowledge = (
      doc: Pick<LegalDocumentEntity, 'documentType' | 'version' | 'documentHash'>,
      session?: ClientSession,
    ) => {
      const key = {
        tenantId: principal.tenantId,
        principalType: principal.principalType,
        principalId: principal.principalId,
        documentType: doc.documentType,
        documentVersion: doc.version,
        documentHash: doc.documentHash,
      };
      return this.acceptanceModel.updateOne(key, {
        $setOnInsert: {
          ...key,
          email: normalizeString(input.email),
          acceptedAt: now,
          ipAddress: normalizeString(input.ipAddress),
          userAgent: normalizeString(input.userAgent),
          requestId: normalizeString(input.requestId),
          sessionId: normalizeString(input.sessionId),
        },
      }, { upsert: true, ...(session ? { session } : {}) }).exec();
    };

    if (this.policyActivation) {
      if (this.documentModel.db !== this.acceptanceModel.db) {
        throw new ServiceUnavailableException('Legal documents and acceptance do not share an owner connection.');
      }
      await this.policyActivation.withCurrentPresentation(
        normalizeLocale(locale), input.policyPresentation, now, async (documents, session) => {
          for (const doc of documents) await acknowledge(doc, session);
        },
      );
    } else {
      const current = await this.getCurrentRequiredDocuments(locale, now);
      await Promise.all(current.data.map((doc) => acknowledge(doc)));
    }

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
      LEGACY_DOCUMENTS.map((doc) => {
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
        ...(locale === 'en' ? { version: { $ne: REVISED_LEGAL_VERSION } } : {}),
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

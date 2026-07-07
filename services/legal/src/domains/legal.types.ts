export const LEGAL_DOCUMENT_TYPES = [
  'terms_and_conditions',
  'privacy_policy',
  'ai_acceptable_use_policy',
] as const;

export type LegalDocumentType = (typeof LEGAL_DOCUMENT_TYPES)[number];
export type PrincipalType = 'user' | 'client' | 'device';

export type LegalCommandMessage = {
  internalToken?: string;
  tenantId?: string;
  principalType?: PrincipalType;
  principalId?: string;
  email?: string;
  locale?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  sessionId?: string;
  query?: Record<string, unknown>;
};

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

export type PrincipalInput = {
  tenantId?: string;
  principalType?: PrincipalType;
  principalId?: string;
  email?: string;
};

export type AcceptInput = PrincipalInput & {
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
  sessionId?: string;
};

export type AuditListInput = {
  tenantId?: string;
  principalId?: string;
  documentType?: string;
  documentVersion?: string;
  limit?: number;
};

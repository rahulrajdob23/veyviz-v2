export type LegalDocumentType =
  | 'terms_and_conditions'
  | 'privacy_policy'
  | 'ai_acceptable_use_policy';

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

export type LegalAcceptanceAuditRow = {
  tenantId: string;
  principalType: 'user' | 'client' | 'device';
  principalId: string;
  email?: string;
  documentType: LegalDocumentType;
  documentVersion: string;
  documentHash: string;
  acceptedAt: string;
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
  sessionId?: string;
};

export type LegalRequestError = Error & {
  code?: string;
  redirectTo?: string;
  status?: number;
};

const LEGAL_DOCUMENT_SHORT_LABELS: Record<LegalDocumentType, string> = {
  terms_and_conditions: 'Terms and Conditions',
  privacy_policy: 'Privacy Policy',
  ai_acceptable_use_policy: 'AI & Surveillance Acceptable Use Policy',
};

export function getLegalDocumentShortLabel(documentType: LegalDocumentType): string {
  return LEGAL_DOCUMENT_SHORT_LABELS[documentType];
}

export function getLegalDocumentUrl(documentType: LegalDocumentType): string {
  return `/legal/docs?document=${encodeURIComponent(documentType)}`;
}

export function isLegalAcceptanceRequiredPayload(value: unknown): value is {
  code: 'LEGAL_ACCEPTANCE_REQUIRED';
  redirectTo?: string;
} {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { code?: unknown }).code === 'LEGAL_ACCEPTANCE_REQUIRED'
  );
}

export function isLegalStatusUnauthorized(error: unknown): error is LegalRequestError {
  return (
    Boolean(error) && typeof error === 'object' && (error as { status?: unknown }).status === 401
  );
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const error = new Error(
      isLegalAcceptanceRequiredPayload(payload)
        ? 'LEGAL_ACCEPTANCE_REQUIRED'
        : `Request failed with status ${response.status}`,
    ) as LegalRequestError;
    error.status = response.status;

    if (isLegalAcceptanceRequiredPayload(payload)) {
      error.code = payload.code;
      error.redirectTo = payload.redirectTo;
    }

    throw error;
  }
  return payload as T;
}

export async function fetchLegalAcceptanceStatus(): Promise<LegalAcceptanceStatus> {
  const response = await fetch('/web-api/legal/me', {
    cache: 'no-store',
  });
  return readJsonResponse<LegalAcceptanceStatus>(response);
}

export async function acceptCurrentLegalDocuments(): Promise<LegalAcceptanceStatus> {
  const response = await fetch('/web-api/legal/accept', {
    method: 'POST',
    cache: 'no-store',
  });
  return readJsonResponse<LegalAcceptanceStatus>(response);
}

export async function fetchLegalAcceptanceAudit(): Promise<{
  data: LegalAcceptanceAuditRow[];
}> {
  const response = await fetch('/web-api/legal/admin/acceptances?limit=200', {
    cache: 'no-store',
  });
  return readJsonResponse<{ data: LegalAcceptanceAuditRow[] }>(response);
}

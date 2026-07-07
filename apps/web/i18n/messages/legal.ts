const LEGAL_ACCEPT_MESSAGES = {
  eyebrow: 'Legal acceptance',
  loadingTitle: 'Loading legal documents...',
  loadingDescription: 'Checking the current required documents for this tenant.',
  errorTitle: 'Legal status unavailable',
  retry: 'Retry',
  title: 'Review and accept required legal documents',
  description:
    'Before using Veyviz product modules, confirm the current Terms and Conditions, Privacy Policy, and AI and Surveillance Acceptable Use Policy.',
  versionBadge: 'Version {version}',
  effectiveBadge: 'Effective {date}',
  updatedTitle: 'Legal documents updated',
  updatedDescription:
    'We have updated our legal documents. Please review and accept the latest version to continue.',
  documentsTitle: 'Current required documents',
  documentVersion: 'Version {version}',
  readDocumentAction: 'Read document',
  readDocumentLink: 'Click here to read the {document}.',
  documentDialogTitle: 'Legal document',
  documentDialogDescription: 'Version {version}, effective {date}.',
  openPublicDocument: 'Open public page',
  closeDocument: 'Close',
  acknowledgementTitle: 'Required acknowledgements',
  acks: {
    terms: 'I have read and agree to the Veyviz Terms and Conditions.',
    privacy: 'I acknowledge the Veyviz Privacy Policy.',
    lawfulUse: 'I agree to use Veyviz only for lawful and authorized business purposes.',
    aiReview:
      'I understand AI outputs may be inaccurate and must be verified before critical action.',
  },
  accept: 'Accept and continue',
  accepting: 'Accepting...',
  signOut: 'Sign out',
  acceptIncompleteTitle: 'Acceptance incomplete',
  acceptIncompleteDescription:
    'All current required documents must be accepted before product access is restored.',
  acceptFailedTitle: 'Acceptance failed',
  acceptFailedDescription: 'Legal documents could not be accepted.',
};

const LEGAL_PUBLIC_MESSAGES = {
  brandAlt: 'Veyviz',
  title: 'Veyviz legal documents',
  description:
    'Read-only copies of the current public legal documents. Acceptance is recorded only after you sign in.',
  loading: 'Loading legal documents...',
  loadFailed: 'Legal documents could not be loaded.',
  backToLogin: 'Back to sign in',
  documentListTitle: 'Documents',
};

const LEGAL_AUDIT_MESSAGES = {
  title: 'Legal Acceptance Audit',
  description: 'Tenant-scoped proof of who accepted each required document version.',
  refresh: 'Refresh',
  loading: 'Loading legal acceptance records...',
  loadFailed: 'Legal acceptance records could not be loaded.',
  empty: 'No legal acceptance records found.',
  accessDeniedTitle: 'Legal audit access denied',
  accessDeniedMessage:
    'Your account needs legal acceptance audit permission to view legal acceptance records.',
  accessDeniedAction: 'Return to dashboard',
  columns: {
    user: 'User',
    document: 'Document',
    acceptedAt: 'Accepted at',
    evidence: 'Evidence',
  },
};

const LEGAL_SHELL_AUTH_MESSAGES = {
  legalGateTitle: 'Legal acceptance required',
  legalGateDescription:
    'Opening the current legal acceptance page before product access continues.',
};

const LEGAL_SETTINGS_PAGE_MESSAGES = {
  legalAcceptanceCardTitle: 'Legal Acceptance',
  legalAcceptanceCardDescription: 'Review user acceptance proof for required legal documents.',
};

export const LEGAL_MESSAGES = {
  en: {
    settings: {
      page: LEGAL_SETTINGS_PAGE_MESSAGES,
    },
    shell: {
      auth: LEGAL_SHELL_AUTH_MESSAGES,
    },
    legal: {
      accept: LEGAL_ACCEPT_MESSAGES,
      audit: LEGAL_AUDIT_MESSAGES,
      public: LEGAL_PUBLIC_MESSAGES,
    },
  },
  ar: {
    settings: {
      page: LEGAL_SETTINGS_PAGE_MESSAGES,
    },
    shell: {
      auth: LEGAL_SHELL_AUTH_MESSAGES,
    },
    legal: {
      accept: LEGAL_ACCEPT_MESSAGES,
      audit: LEGAL_AUDIT_MESSAGES,
      public: LEGAL_PUBLIC_MESSAGES,
    },
  },
} as const;

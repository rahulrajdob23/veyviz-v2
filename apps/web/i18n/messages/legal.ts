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

const LEGAL_AUDIT_MESSAGES_EN = {
  title: 'Policy acceptance record',
  description: 'Who accepted each Veyviz policy, and when.',
  refresh: 'Refresh',
  loading: 'Loading acceptance records...',
  loadFailed:
    'We could not load the acceptance records. Use Refresh to try again, and contact your Veyviz administrator if it keeps failing.',
  empty:
    'Nobody has accepted a policy yet. Records appear here as soon as your people sign in and accept the terms, the privacy policy and the AI and camera use policy.',
  accessDeniedTitle: 'You do not have access to this record',
  accessDeniedMessage:
    'Only accounts allowed to see policy acceptance can open this page. Ask an administrator on your account to give you access.',
  accessDeniedAction: 'Back to dashboard',
  columns: {
    user: 'Who accepted',
    document: 'Policy',
    acceptedAt: 'Accepted on',
    evidence: 'Recorded from',
  },
  documents: {
    terms_and_conditions: 'Terms and conditions',
    privacy_policy: 'Privacy policy',
    ai_acceptable_use_policy: 'AI and camera use policy',
  },
  principalTypes: {
    user: 'Team member',
    client: 'Connected system',
    device: 'Device on site',
  },
  unnamedAccount: 'Account with no email address',
  versionLabel: 'Version {version}',
  notRecorded: 'Not recorded',
};

const LEGAL_AUDIT_MESSAGES_AR = {
  title: 'سجل الموافقة على السياسات',
  description: 'من وافق على كل سياسة من سياسات Veyviz، ومتى.',
  refresh: 'تحديث',
  loading: 'جارٍ تحميل سجلات الموافقة...',
  loadFailed:
    'تعذّر تحميل سجلات الموافقة. استخدم زر التحديث للمحاولة مرة أخرى، وتواصل مع مسؤول Veyviz لديك إذا استمرت المشكلة.',
  empty:
    'لم يوافق أحد على أي سياسة بعد. تظهر السجلات هنا بمجرد أن يسجّل أفراد فريقك الدخول ويوافقوا على الشروط وسياسة الخصوصية وسياسة استخدام الذكاء الاصطناعي والكاميرات.',
  accessDeniedTitle: 'ليس لديك صلاحية الاطلاع على هذا السجل',
  accessDeniedMessage:
    'يمكن فتح هذه الصفحة للحسابات المصرّح لها بالاطلاع على سجل الموافقة على السياسات فقط. اطلب من أحد المسؤولين في حسابك منحك هذه الصلاحية.',
  accessDeniedAction: 'العودة إلى لوحة المعلومات',
  columns: {
    user: 'من وافق',
    document: 'السياسة',
    acceptedAt: 'تاريخ الموافقة',
    evidence: 'مسجّل من',
  },
  documents: {
    terms_and_conditions: 'الشروط والأحكام',
    privacy_policy: 'سياسة الخصوصية',
    ai_acceptable_use_policy: 'سياسة استخدام الذكاء الاصطناعي والكاميرات',
  },
  principalTypes: {
    user: 'عضو في الفريق',
    client: 'نظام مرتبط',
    device: 'جهاز في الموقع',
  },
  unnamedAccount: 'حساب بدون بريد إلكتروني',
  versionLabel: 'الإصدار {version}',
  notRecorded: 'غير مسجّل',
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
      audit: LEGAL_AUDIT_MESSAGES_EN,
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
      audit: LEGAL_AUDIT_MESSAGES_AR,
      public: LEGAL_PUBLIC_MESSAGES,
    },
  },
} as const;

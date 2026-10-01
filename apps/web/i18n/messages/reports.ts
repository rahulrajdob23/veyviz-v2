export const REPORTS_MESSAGES = {
  en: {
    reports: {
      page: {
        emailRecipientsChecking: 'Checking report email recipients...',
        emailRecipientsAvailable: 'Report email recipients are configured.',
        emailRecipientsMissing:
          'Add at least one recipient in report settings before enabling email delivery.',
        emailRecipientsUnavailable:
          'Report recipients could not be checked, so email delivery is unavailable.',
        emailRecipientsRequired:
          'Email delivery is unavailable until at least one report recipient is configured.',
        deliveryStatusPermissionRequired:
          'You can create this report, but your access does not include its delivery status.',
      },
    },
  },
  ar: {
    reports: {
      page: {
        emailRecipientsChecking: 'جارٍ التحقق من مستلمي البريد الإلكتروني للتقرير...',
        emailRecipientsAvailable: 'تم إعداد مستلمي البريد الإلكتروني للتقرير.',
        emailRecipientsMissing:
          'أضف مستلمًا واحدًا على الأقل من إعدادات التقارير قبل تفعيل الإرسال بالبريد الإلكتروني.',
        emailRecipientsUnavailable:
          'تعذر التحقق من مستلمي التقرير، لذا لا يتوفر الإرسال بالبريد الإلكتروني.',
        emailRecipientsRequired:
          'لا يتوفر الإرسال بالبريد الإلكتروني حتى يتم إعداد مستلم واحد على الأقل للتقرير.',
        deliveryStatusPermissionRequired:
          'يمكنك إنشاء هذا التقرير، لكن صلاحياتك لا تشمل عرض حالة تسليمه.',
      },
    },
  },
} as const;

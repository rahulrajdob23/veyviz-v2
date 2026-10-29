export const REPORTS_MESSAGES = {
  en: {
    reports: {
      browser: {
        enable: 'Use device AI when available',
        description: 'LFM3 selects verified report facts on this device. First use downloads about 1.4 GB. Standard generation is used when device AI is unavailable.',
        idle: 'Ready to generate a report.',
        loading: 'Loading device AI. First download may take a few minutes.',
        selecting: 'Selecting verified report facts on this device…',
        ready: 'Report content is ready.',
        fallback: 'Using standard report generation.',
        skip: 'Use standard generation now',
      },
      template: {
        unavailable: 'Unavailable',
        timezoneLabel: 'Report timezone (IANA)',
        timezonePlaceholder: 'Service default, or America/New_York',
        invalidTimezone: 'Choose a valid IANA timezone, such as America/New_York.',
      },
      page: {
        stateCheckingRun: 'Checking whether the report was saved',
        runUnconfirmed: 'This run is not confirmed yet. Check saved reports before starting another. Your original run key has been kept.',
        unavailable: 'Unavailable',
        timezoneLabel: 'Report timezone (IANA)',
        timezonePlaceholder: 'Service default, or America/New_York',
        invalidTimezone: 'Choose a valid IANA timezone, such as America/New_York.',
        generatedDeliveryFailed: 'The report was saved. Email delivery was refused or failed; no delivery is confirmed.',
        generatedDeliveryUnknown: 'The report was saved. Email delivery status is unavailable; no delivery is confirmed.',
        historyTitle: 'Recent saved reports',
        historyEmpty: 'No recent saved reports are available for your camera access.',
        historyUnavailable: 'Saved reports could not be loaded.',
        openArtifact: 'Open original PDF',
        refreshArtifact: 'Check PDF access',
        artifactChecking: 'Checking PDF access…',
        artifactAvailable: 'This PDF is available to open.',
        artifactUnavailable: 'This PDF is unavailable. The saved report remains in your history.',
        emailRecipientsChecking: 'Checking report email recipients...',
        emailRecipientsAvailable: 'A report recipient is assigned to this site.',
        emailRecipientsMissing:
          'Select a site with an assigned report recipient before enabling email delivery.',
        emailRecipientsUnavailable:
          'Report recipients could not be checked, so email delivery is unavailable.',
        emailRecipientsRequired:
          'Email delivery requires a report recipient assigned to this site.',
        deliveryStatusPermissionRequired:
          'You can create this report, but your access does not include its delivery status.',
      },
    },
  },
  ar: {
    reports: {
      browser: {
        enable: 'استخدام ذكاء الجهاز عند توفره',
        description: 'يختار LFM3 حقائق التقرير الموثقة على هذا الجهاز. يتطلب الاستخدام الأول تنزيل نحو 1.4 غيغابايت. يُستخدم إنشاء التقارير المعتاد عند تعذر ذكاء الجهاز.',
        idle: 'جاهز لإنشاء التقرير.',
        loading: 'جارٍ تحميل ذكاء الجهاز. قد يستغرق التنزيل الأول بضع دقائق.',
        selecting: 'جارٍ اختيار حقائق التقرير الموثقة على هذا الجهاز…',
        ready: 'محتوى التقرير جاهز.',
        fallback: 'يُستخدم إنشاء التقارير المعتاد.',
        skip: 'استخدام الإنشاء المعتاد الآن',
      },
      template: {
        unavailable: 'غير متاح',
        timezoneLabel: 'المنطقة الزمنية للتقرير (IANA)',
        timezonePlaceholder: 'الافتراضية للخدمة، أو Asia/Riyadh',
        invalidTimezone: 'اختر منطقة زمنية صالحة مثل Asia/Riyadh.',
      },
      page: {
        stateCheckingRun: 'جارٍ التحقق مما إذا كان التقرير قد حُفظ',
        runUnconfirmed: 'لم يتم تأكيد هذا التشغيل بعد. تحقق من التقارير المحفوظة قبل بدء تشغيل آخر. تم الاحتفاظ بمفتاح التشغيل الأصلي.',
        unavailable: 'غير متاح',
        timezoneLabel: 'المنطقة الزمنية للتقرير (IANA)',
        timezonePlaceholder: 'الافتراضية للخدمة، أو Asia/Riyadh',
        invalidTimezone: 'اختر منطقة زمنية صالحة مثل Asia/Riyadh.',
        generatedDeliveryFailed: 'تم حفظ التقرير. تم رفض إرسال البريد الإلكتروني أو فشل؛ لم يتم تأكيد التسليم.',
        generatedDeliveryUnknown: 'تم حفظ التقرير. حالة إرسال البريد الإلكتروني غير متاحة؛ لم يتم تأكيد التسليم.',
        historyTitle: 'التقارير المحفوظة الأخيرة',
        historyEmpty: 'لا توجد تقارير محفوظة حديثة متاحة للكاميرات المسموح لك بالوصول إليها.',
        historyUnavailable: 'تعذر تحميل التقارير المحفوظة.',
        openArtifact: 'فتح ملف PDF الأصلي',
        refreshArtifact: 'التحقق من الوصول إلى PDF',
        artifactChecking: 'جارٍ التحقق من الوصول إلى PDF…',
        artifactAvailable: 'يمكن فتح ملف PDF هذا.',
        artifactUnavailable: 'ملف PDF هذا غير متاح. يبقى التقرير المحفوظ في سجلك.',
        emailRecipientsChecking: 'جارٍ التحقق من مستلمي البريد الإلكتروني للتقرير...',
        emailRecipientsAvailable: 'يوجد مستلم تقارير معيّن لهذا الموقع.',
        emailRecipientsMissing:
          'اختر موقعًا له مستلم تقارير معيّن قبل تفعيل الإرسال بالبريد الإلكتروني.',
        emailRecipientsUnavailable:
          'تعذر التحقق من مستلمي التقرير، لذا لا يتوفر الإرسال بالبريد الإلكتروني.',
        emailRecipientsRequired:
          'يتطلب الإرسال بالبريد الإلكتروني مستلم تقارير معيّنًا لهذا الموقع.',
        deliveryStatusPermissionRequired:
          'يمكنك إنشاء هذا التقرير، لكن صلاحياتك لا تشمل عرض حالة تسليمه.',
      },
    },
  },
} as const;

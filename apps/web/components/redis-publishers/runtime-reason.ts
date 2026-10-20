const reasons: Record<string, readonly [string, string]> = {
  publisher_revoked: ['Access is revoked. Reactivate this publisher only if access is approved.', 'تم إلغاء الوصول. أعد تفعيل الناشر فقط بعد الموافقة على الوصول.'],
  publisher_expired: ['Access has expired. Ask an administrator to renew the publisher access.', 'انتهت صلاحية الوصول. اطلب من المسؤول تجديد وصول الناشر.'],
  redis_publisher_data_plane_inactive: ['Publishing is not enabled. Ask an administrator to enable the publisher connection.', 'النشر غير مفعّل. اطلب من المسؤول تفعيل اتصال الناشر.'],
  redis_acl_apply_failed: ['The access list could not be applied. Ask an administrator to check the Redis access configuration.', 'تعذر تطبيق قائمة الوصول. اطلب من المسؤول مراجعة إعدادات وصول Redis.'],
  redis_acl_not_applied: ['The access list is awaiting application. Refresh after the administrator applies it.', 'قائمة الوصول بانتظار التطبيق. حدّث الصفحة بعد أن يطبقها المسؤول.'],
  redis_gateway_not_reachable: ['The Redis gateway is unreachable. Check the connection with your administrator, then refresh.', 'يتعذر الوصول إلى بوابة Redis. راجع الاتصال مع المسؤول ثم حدّث الصفحة.'],
  redis_publisher_ready: ['The publisher connection is ready.', 'اتصال الناشر جاهز.'],
  redis_publisher_canary_writer_not_configured: ['The connection check is not configured. Ask an administrator to configure it before retrying.', 'فحص الاتصال غير مهيأ. اطلب من المسؤول تهيئته قبل إعادة المحاولة.'],
  redis_publisher_canary_ping_passed: ['The connection check passed.', 'نجح فحص الاتصال.'],
  redis_publisher_canary_ping_failed: ['The connection check failed. Check the gateway and credentials with your administrator, then retry.', 'فشل فحص الاتصال. راجع البوابة وبيانات الاعتماد مع المسؤول ثم أعد المحاولة.'],
};

export function runtimeReasonMessage(code: string, locale = 'en') {
  return reasons[code]?.[locale.startsWith('ar') ? 1 : 0] ?? (locale.startsWith('ar')
    ? 'تعذر تأكيد حالة الاتصال. حدّث الصفحة، وإذا استمرت المشكلة فاتصل بالدعم.'
    : 'The connection status could not be confirmed. Refresh, then contact support if the problem continues.');
}

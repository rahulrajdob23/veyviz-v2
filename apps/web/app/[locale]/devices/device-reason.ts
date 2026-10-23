const reasons: Record<string, readonly [string, string]> = {
  unknown_device: ['This connector is not registered. Check its enrollment before retrying.', 'هذا الموصل غير مسجل. تحقق من تسجيله قبل إعادة المحاولة.'],
  ambiguous_device_id: ['The connector identity is ambiguous. Ask an administrator to review its registration.', 'هوية الموصل غير محددة. اطلب من المسؤول مراجعة تسجيله.'],
  publisher_control_unavailable: ['Publisher access could not be checked. Try again, then contact your administrator.', 'تعذر التحقق من وصول الناشر. أعد المحاولة ثم اتصل بالمسؤول.'],
};

export function deviceReasonMessage(reason: string | undefined, locale = 'en') {
  return reasons[reason ?? '']?.[locale.startsWith('ar') ? 1 : 0] ?? (locale.startsWith('ar')
    ? 'راجع تسجيل الموصل وتعيينات الكاميرا. إذا استمرت المشكلة فاتصل بالمسؤول.'
    : 'Review the connector registration and camera mappings. Contact your administrator if the issue continues.');
}

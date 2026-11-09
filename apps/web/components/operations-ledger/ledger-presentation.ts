const terms: Record<string, readonly [string, string]> = {
  generic_alert: ['Configured alert response', 'استجابة لتنبيه مهيأ'],
  producer_reported_unverified: ['Producer-reported event time; clock accuracy is unverified.', 'وقت الحدث كما أبلغ عنه المصدر؛ لم يتم التحقق من دقة الساعة.'],
  producer_reported_bounded: ['Producer-reported event time with configured clock bounds.', 'وقت الحدث كما أبلغ عنه المصدر ضمن حدود الساعة المهيأة.'],
  strong: ['Strong evidence', 'أدلة قوية'], warning: ['Evidence needs attention', 'الأدلة تحتاج إلى مراجعة'], weak: ['Weak evidence', 'أدلة ضعيفة'],
  open: ['Open', 'مفتوح'], acknowledged: ['Acknowledged', 'تم الإقرار'], reviewing: ['Being reviewed', 'قيد المراجعة'], under_review: ['Under review', 'قيد المراجعة'],
  authorized: ['Authorized', 'مصرح به'], escalated: ['Escalated', 'تم التصعيد'], snoozed: ['Snoozed', 'مؤجل'], incident_locked: ['Incident locked', 'الحادث مقفل'],
  resolved: ['Resolved', 'تم الحل'], assigned_action: ['Action assigned', 'تم إسناد الإجراء'], false_alert: ['False alert', 'تنبيه خاطئ'], false_positive: ['False positive', 'نتيجة إيجابية خاطئة'],
  not_configured: ['Not configured', 'غير مهيأ'], rate_configured: ['Rate configured', 'تم تحديد السعر'], booking_configured: ['Booking configured', 'تم إعداد الحجز'],
  pos_configured: ['Point of sale configured', 'تم إعداد نقطة البيع'], manual_formula_approved: ['Calculation approved', 'تم اعتماد طريقة الحساب'],
  configured_or_not_applicable: ['Configured or not applicable', 'مهيأ أو غير منطبق'],
  ready: ['Ready', 'جاهز'], needs_published_drawing: ['Publish a drawing to continue', 'انشر رسماً للمتابعة'], needs_camera: ['Select a camera to continue', 'اختر كاميرا للمتابعة'],
  calibration_mismatch: ['Publish matching calibration', 'انشر معايرة مطابقة'], evidence_weak: ['Improve evidence quality', 'حسّن جودة الأدلة'], paused: ['Paused', 'متوقف مؤقتاً'], requires_dual_approval: ['Two approvals required', 'يلزم اعتمادان'],
  cash_office: ['Cash office', 'مكتب النقد'], forecourt: ['Forecourt', 'ساحة المحطة'], tank_area: ['Tank area', 'منطقة الخزانات'], dubbing_room: ['Dubbing room', 'غرفة الدبلجة'],
  set_floor: ['Studio floor', 'أرضية الاستوديو'], refresh_area: ['Refreshment area', 'منطقة الاستراحة'], lounge_reception: ['Lounge and reception', 'الصالة والاستقبال'], custom: ['Custom area', 'منطقة مخصصة'],
  entry_exit: ['Entry and exit', 'الدخول والخروج'], inside_area: ['Inside area', 'داخل المنطقة'], wide_context: ['Area overview', 'نظرة عامة على المنطقة'], face_identity: ['Face identification', 'التعرف على الوجه'], evidence_only: ['Evidence only', 'للأدلة فقط'],
  shift: ['Shift', 'وردية'], room_booking: ['Room booking', 'حجز غرفة'], active_shoot: ['Active filming', 'تصوير جارٍ'], maintenance_override: ['Maintenance override', 'استثناء الصيانة'], cash_handover_window: ['Cash handover window', 'فترة تسليم النقد'],
  controlled_area_entry_outside_window: ['Controlled area entry outside allowed hours', 'دخول منطقة مقيدة خارج الوقت المسموح'],
  controlled_area_entry_during_allowed_window: ['Controlled area entry during allowed hours', 'دخول منطقة مقيدة في الوقت المسموح'],
  restricted_area_presence: ['Restricted area presence', 'وجود في منطقة مقيدة'], dwell_beyond_threshold: ['Dwell time above limit', 'تجاوز مدة البقاء'], occupancy_above_limit: ['Occupancy above limit', 'تجاوز حد الإشغال'],
  occupancy_after_context_end: ['Occupancy after scheduled activity', 'إشغال بعد انتهاء النشاط المجدول'], active_context_restricted_presence: ['Restricted presence during scheduled activity', 'وجود مقيد أثناء النشاط المجدول'],
  selected_camera_identity_required: ['Identity check required', 'يلزم التحقق من الهوية'], petrol_pump_cash_office: ['Fuel station cash office', 'مكتب نقد محطة الوقود'], studio_room_booking: ['Studio room booking', 'حجز غرفة الاستوديو'],
  restricted_area_dwell: ['Dwell in restricted area', 'بقاء في منطقة مقيدة'], studio_active_shoot: ['Studio filming', 'تصوير الاستوديو'], staff_coverage_uniform: ['Staff coverage and uniform', 'تغطية الموظفين والزي الموحد'],
};

export function ledgerTerm(value: string | undefined, locale = 'en'): string {
  const term = value ? terms[value] : undefined;
  return term?.[locale.startsWith('ar') ? 1 : 0] ?? (locale.startsWith('ar') ? 'غير متاح' : 'Unavailable');
}

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../../..');
const source = fs.readFileSync(path.join(root, 'apps/web/components/drawing/DrawingRuleSetEditor.tsx'), 'utf8');
const literal = source.match(/export const RULE_SET_LABELS = (\{[\s\S]*?\n\});/)[1];
const english = Function(`return (${literal})`)();
const arabic = {
  ruleSetTitle: 'القواعد والأشكال المشتركة', ruleList: 'اختيار قاعدة الرسم', ruleName: 'اسم القاعدة',
  ruleId: 'معرّف القاعدة', geometryId: 'معرّف الشكل', shapeName: 'اسم الشكل',
  addRule: 'إضافة قاعدة إلى الشكل', duplicateRule: 'نسخ القاعدة', deleteRule: 'حذف القاعدة',
  duplicateShape: 'نسخ الشكل', deleteShape: 'حذف الشكل وقواعده',
  sharedShapeNotice: 'تحريك هذا الشكل يحدّث جميع القواعد التي تستخدمه.',
  activationUnsupported: 'يمكن حفظ هذه المسودة كاملة. التفعيل غير متاح حتى يتم التحقق من توافق المقيّم وعامل المعالجة.',
  activationReady: 'يمكن نشر قواعد الطابور والإشغال المعتمدة.',
  activationReviewRequired: 'اعتمد القواعد المفعّلة واستخدم شروطاً مدعومة قبل النشر.',
  selectShapeForRule: 'اختر شكلاً لإضافة قاعدة.', enabled: 'القاعدة مفعّلة', review: 'حالة المراجعة',
  reviewRequired: 'تتطلب المراجعة', approved: 'معتمدة', alertType: 'نوع التنبيه', noAlert: 'بلا تنبيه',
  severity: 'تجاوز مستوى الخطورة', defaultSeverity: 'القيمة الافتراضية لنوع التنبيه', conditions: 'الشروط',
  conditionOperator: 'عامل الشروط', allConditions: 'جميع الشروط', anyConditions: 'أي شرط',
  addCondition: 'إضافة شرط', removeCondition: 'حذف الشرط', predicate: 'نوع الشرط',
  occupancy_count: 'عدد الإشغال', queue_depth: 'طول الطابور', line_crossing_count: 'عدد عبور الخط',
  presence_count: 'عدد المتواجدين', individual_dwell: 'مدة بقاء الفرد', detection_confidence: 'ثقة الاكتشاف', lpr_policy_outcome: 'نتيجة سياسة اللوحات',
  comparison: 'المقارنة', value: 'الحد', minimumSubjects: 'الحد الأدنى للأفراد', minimumDwellSeconds: 'الحد الأدنى للبقاء بالثواني',
  minimumTrackConfidence: 'الحد الأدنى لثقة التتبع', minimumConfidence: 'الحد الأدنى للثقة',
  predicateDirection: 'اتجاه العبور', rollingIntervalSeconds: 'الفترة المتحركة بالثواني', outcome: 'نتيجة السياسة',
  schedule: 'جدول الحوادث', alwaysActive: 'نشط دائماً', windows: 'فترات مجدولة', timezone: 'المنطقة الزمنية',
  addWindow: 'إضافة فترة مجدولة', removeWindow: 'حذف الفترة المجدولة', startTime: 'وقت البداية', endTime: 'وقت النهاية',
  episodePolicy: 'سياسة الحوادث', clearDurationSeconds: 'مدة زوال الحالة بالثواني', cooldownSeconds: 'مدة الانتظار بالثواني', evidenceLossGraceSeconds: 'مهلة فقد الأدلة بالثواني',
  measurement: 'ارتباط القياس', measurementKind: 'نوع القياس', objectClass: 'فئة الكائن',
  bindingEnabled: 'الارتباط مفعّل', currentAnalyticsEnabled: 'التحليلات الحالية', historyAnalyticsEnabled: 'التحليلات التاريخية',
  siteOccupancyContribution: 'المساهمة في إشغال الموقع', freshnessThresholdSeconds: 'حد حداثة القياس بالثواني',
  requiredCapabilities: 'القدرات المطلوبة (مفصولة بفواصل)', validationError: 'التحقق من المسودة',
  measuredFloor: 'الطابق المقاس', measuredZone: 'المنطقة المقاسة', noTarget: 'بلا هدف صريح',
  addBinding: 'إضافة ارتباط قياس', removeBinding: 'حذف ارتباط القياس',
  alertTypesLoading: 'جارٍ تحميل أنواع التنبيهات…', alertTypesLoadFailed: 'تعذّر تحميل أنواع التنبيهات.',
  alertTypesRetry: 'إعادة المحاولة', alertTypesEmpty: 'لا توجد أنواع تنبيهات مفعّلة.', alertTypesSettings: 'فتح الإعدادات',
  alertTypeInvalid: 'نوع التنبيه المحفوظ مفقود أو غير مفعّل.', mappingSummary: 'ملخص الربط', channels: 'القنوات', noChannels: 'بلا قنوات إشعارات',
  geometryEnabled: 'القياس مفعّل', geometrySiteEntry: 'مدخل الموقع الخارجي', geometryFloorEntry: 'مدخل الطابق', geometryStoreEntry: 'مدخل المتجر', geometryPassage: 'ممر',
  geometryDirection: 'الاتجاه', geometryCountingBehavior: 'وضع العد', geometryCountingSchedule: 'جدول العد والتنبيه', geometryScheduleMode: 'وضع جدول العد',
  geometryScheduleStart: 'وقت بداية العد', geometryScheduleEnd: 'وقت نهاية العد', geometryScheduleDays: 'أيام العد', alwaysCount: 'دائماً (عد جميع مرات العبور)', timedWindow: 'فترة محددة',
};
for (const [language, labels] of [['en', english], ['ar', arabic]]) {
  const file = path.join(root, `apps/web/i18n/messages/${language}.json`);
  const messages = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Existing shared labels retain the owner's wording.
  for (const [key, value] of Object.entries(labels)) if (!(key in messages.drawingTool.canvas)) messages.drawingTool.canvas[key] = value;
  messages.drawingTool.canvas.redo = language === 'en' ? 'Redo' : 'إعادة';
  messages.drawingTool.canvas.finishShape = language === 'en' ? 'Finish shape' : 'إنهاء الشكل';
  // This earlier panel key collided with the legacy geometry label.
  if (messages.drawingTool.canvas.direction === 'Crossing direction' || messages.drawingTool.canvas.direction === 'اتجاه العبور') delete messages.drawingTool.canvas.direction;
  fs.writeFileSync(file, JSON.stringify(messages, null, 2) + '\n');
}

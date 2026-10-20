import { resolveLocale } from '../i18n';

export type OperatorLocale = 'en' | 'ar';
type Labels = readonly [en: string, ar: string];

// Presentation only: these keys still identify rules, filters and stored events.
const ALERT_LABELS: Readonly<Record<string, Labels>> = {
  watchlist_match: ['Watchlist match', 'تطابق مع قائمة المراقبة'],
  fight: ['Fight detected', 'تم رصد شجار'],
  unattended_baggage: ['Unattended baggage', 'أمتعة متروكة'],
  crowd_threshold_exceeded: ['Crowd threshold exceeded', 'تم تجاوز حد الازدحام'],
  ai_rule_queue_threshold: ['Queue threshold exceeded', 'تم تجاوز حد الطابور'],
  ai_rule_dwell_threshold: ['Dwell threshold exceeded', 'تم تجاوز مدة البقاء'],
  ai_rule_restricted_presence: ['Restricted zone presence', 'وجود في منطقة محظورة'],
  perimeter: ['Perimeter breach', 'اختراق المحيط'],
  tamper: ['Camera tamper', 'عبث بالكاميرا'],
  cameras_offline: ['Cameras offline', 'كاميرات غير متصلة'],
  video_publishing_blocked: ['Site cannot send video', 'الموقع غير قادر على إرسال الفيديو'],
  intrusion: ['Intrusion', 'تسلل'],
  glass_break: ['Glass break', 'كسر زجاج'],
  fire: ['Fire / smoke', 'حريق / دخان'],
  escalator: ['Escalator anomaly', 'خلل في السلم المتحرك'],
  lnpr_detection: ['License plate detected', 'تم رصد لوحة مركبة'],
  lpr_monitored_vehicle: ['Monitored vehicle detected', 'تم رصد مركبة مراقبة'],
  lpr_restricted_vehicle: ['Restricted vehicle detected', 'تم رصد مركبة محظورة'],
  lpr_authority_flagged: ['Vehicle flagged to authorities', 'تم إبلاغ الجهات المختصة عن المركبة'],
  lpr_visit_escalated: ['Vehicle visit escalated', 'تم تصعيد زيارة المركبة'],
  motion_detected: ['Motion detected', 'تم رصد حركة'],
  line_crossing: ['Line crossing', 'عبور خط'],
  intrusion_detected: ['Intrusion detected', 'تم رصد تسلل'],
  loitering_detected: ['Loitering detected', 'تم رصد تجول'],
  camera_offline: ['Camera offline', 'الكاميرا غير متصلة'],
};

const UNAVAILABLE: Readonly<Record<string, Labels>> = {
  alerttype: ['Alert type unavailable', 'نوع التنبيه غير متاح'],
  camera: ['Camera name unavailable', 'اسم الكاميرا غير متاح'],
  site: ['Site name unavailable', 'اسم الموقع غير متاح'],
  floor: ['Floor name unavailable', 'اسم الطابق غير متاح'],
  zone: ['Zone name unavailable', 'اسم المنطقة غير متاح'],
  rule: ['Rule name unavailable', 'اسم القاعدة غير متاح'],
  area: ['Area name unavailable', 'اسم المساحة غير متاح'],
  recording: ['Recording unavailable', 'التسجيل غير متاح'],
  location: ['Location unavailable', 'الموقع غير متاح'],
  status: ['Status unavailable', 'الحالة غير متاحة'],
  metric: ['Metric name unavailable', 'اسم المقياس غير متاح'],
  resource: ['Name unavailable', 'الاسم غير متاح'],
};

const TERMS: Readonly<Record<string, Labels>> = {
  low: ['Low', 'منخفض'], medium: ['Medium', 'متوسط'], high: ['High', 'مرتفع'],
  critical: ['Critical', 'حرج'], info: ['Information', 'معلومات'],
  operational: ['Operational', 'تشغيلي'], suspicious: ['Suspicious', 'مريب'],
  safety: ['Safety', 'سلامة'], security: ['Security', 'أمن'],
  active: ['Active', 'نشط'], inactive: ['Inactive', 'غير نشط'],
  enabled: ['Enabled', 'مفعّل'], disabled: ['Disabled', 'معطّل'],
  open: ['Open', 'مفتوح'], new: ['New', 'جديد'],
  acknowledged: ['Acknowledged', 'تمت المراجعة'], ack: ['Acknowledged', 'تمت المراجعة'],
  closed: ['Closed', 'مغلق'], resolved: ['Resolved', 'تم الحل'],
  pending: ['Pending', 'قيد الانتظار'], queued: ['Queued', 'في قائمة الانتظار'],
  running: ['Running', 'قيد التنفيذ'], completed: ['Completed', 'مكتمل'],
  failed: ['Failed', 'فشل'], unavailable: ['Unavailable', 'غير متاح'],
  online: ['Online', 'متصل'], offline: ['Offline', 'غير متصل'],
  ready: ['Ready', 'جاهز'], draft: ['Draft', 'مسودة'],
  published: ['Published', 'منشور'], archived: ['Archived', 'مؤرشف'],
  restricted_zone: ['Restricted area', 'منطقة محظورة'],
  entry_line: ['Entry line', 'خط الدخول'], exit_line: ['Exit line', 'خط الخروج'],
  passage_line: ['Passage line', 'خط المرور'], count_zone: ['Counting area', 'منطقة العد'],
  dwell_zone: ['Dwell area', 'منطقة البقاء'], queue_zone: ['Queue area', 'منطقة الطابور'],
  lpr_gate: ['Vehicle gate', 'بوابة المركبات'],
  'edge-ai': ['On-site detection', 'رصد في الموقع'],
  'test-replay': ['TEST REPLAY', 'TEST REPLAY — إعادة تشغيل تجريبية'],
  entry: ['Entry', 'دخول'], exit: ['Exit', 'خروج'],
};

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function localize(labels: Labels, locale: unknown): string {
  return labels[resolveLocale(locale) === 'ar' ? 1 : 0];
}

export function unavailableLabel(kind: string, locale?: unknown): string {
  return localize(UNAVAILABLE[kind.toLowerCase().replace(/[\s_-]/g, '')] ?? UNAVAILABLE.resource, locale);
}

export function resolveAlertDisplayLabel(input: {
  key?: string | null;
  configuredLabel?: string | null;
  locale?: unknown;
  defaultLabel?: string | null;
}): string {
  const key = input.key?.trim() ?? '';
  const builtin = ALERT_LABELS[key];
  const configured = text(input.configuredLabel);
  const starter = text(input.defaultLabel) ?? builtin?.[0];
  if (configured && (!starter || configured !== starter)) return configured;
  return builtin ? localize(builtin, input.locale) : configured ?? unavailableLabel('alertType', input.locale);
}

// Only pass an authoritative name here, never an ID used as a name fallback.
export function displayResourceName(name: unknown, kind: string, locale?: unknown): string {
  return text(name) ?? unavailableLabel(kind, locale);
}

export function operatorTerm(key: unknown, locale?: unknown, fallback?: string): string {
  const value = typeof key === 'string' ? key.trim().toLowerCase() : '';
  return TERMS[value] ? localize(TERMS[value], locale) : fallback ?? unavailableLabel('status', locale);
}

export function isTestReplay(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 3) return false;
  const row = value as Record<string, unknown>;
  if (row.testReplay === true || row.isTestReplay === true) return true;
  if (row.testContext && typeof row.testContext === 'object' &&
      (row.testContext as Record<string, unknown>).kind === 'replay') return true;
  if ([row.alertTags, row.tags].some(tags => Array.isArray(tags) && tags.includes('test-replay'))) return true;
  if ([row.title, row.message, row.summary, row.incidentSummary, row.payloadShort].some(label =>
    typeof label === 'string' && /^TEST REPLAY\b/i.test(label.trimStart()))) return true;
  return isTestReplay(row.presentation, depth + 1) || isTestReplay(row.payload, depth + 1) ||
    isTestReplay(row.extras, depth + 1);
}

export function withTestReplay(label: string, replay: boolean): string {
  if (!replay || /^TEST REPLAY\b/i.test(label.trimStart())) return label;
  return `TEST REPLAY — ${label}`;
}

export function detectionCountLabel(count: number, locale?: unknown): string {
  const value = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  if (resolveLocale(locale) !== 'ar') return `${value} ${value === 1 ? 'detection' : 'detections'}`;
  const formatted = new Intl.NumberFormat('ar').format(value);
  switch (new Intl.PluralRules('ar').select(value)) {
    case 'zero': return 'لا توجد عمليات رصد';
    case 'one': return 'عملية رصد واحدة';
    case 'two': return 'عمليتا رصد';
    case 'few': return `${formatted} عمليات رصد`;
    default: return `${formatted} عملية رصد`;
  }
}

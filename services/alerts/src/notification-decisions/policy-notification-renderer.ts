import {z} from 'zod';
export const PolicyNotificationViewSchema=z.object({reference:z.string().regex(/^notification-occurrence:[a-f0-9]{64}$/),
  kind:z.enum(['stage','reminder']),severity:z.enum(['low','medium','high','critical']),occurredAt:z.number().int().nonnegative().safe(),
  reasonCount:z.number().int().min(1).max(64)}).strict();
/** Neutral policy text has no synthesized Alert event, contact, URL or media field. */
export function policyNotificationText(raw:unknown,locale?:'en'|'ar'){
  const view=PolicyNotificationViewSchema.parse(raw),arabic=locale==='ar';
  const subject=arabic?(view.kind==='reminder'?'تذكير بسياسة الاستجابة':'إشعار بسياسة الاستجابة'):
    view.kind==='reminder'?'Response policy reminder':'Response policy notification';
  const severity=arabic?({low:'منخفض',medium:'متوسط',high:'مرتفع',critical:'حرج'}[view.severity]):view.severity;
  return {subject,text:[subject,`${arabic?'الخطورة':'Severity'}: ${severity}`,`${arabic?'الأسباب':'Reasons'}: ${view.reasonCount}`,
    `${arabic?'الوقت':'Time'}: ${new Date(view.occurredAt).toISOString()}`,`${arabic?'المرجع':'Reference'}: ${view.reference}`].join('\n')};
}

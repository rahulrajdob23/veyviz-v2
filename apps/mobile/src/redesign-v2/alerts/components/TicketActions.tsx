import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import {
  IncidentTaskStatusV3ResultSchema,
  TicketTaskActionV3BodySchema,
  type IncidentTaskStatusV3Result,
  type TicketTaskActionV3Body,
} from '../../../../../../libs/contracts/src/incident-task-context-v3';
import { SecondaryButton } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { useAppLanguage } from '../../i18n';

type TicketScope = {
  tenantId: string; principalId: string; sessionId: string;
  siteId: string; registryId: string; incidentId: string;
};
type TicketRead = { scope: TicketScope; result: IncidentTaskStatusV3Result };
type Ticket = Extract<IncidentTaskStatusV3Result, { available: true }>;
type RequestScope = TicketScope & { eventId: string; cycleId: string };
type Pending = { scope: RequestScope; command: TicketTaskActionV3Body; state: 'queued' | 'syncing' };
type Disposition = 'accepted' | 'queued' | 'conflict' | 'denied' | 'unknown';
type Props = {
  scope: TicketScope | null;
  read: TicketRead | null;
  pending?: Pending;
  online: boolean;
  submit: (scope: RequestScope, command: TicketTaskActionV3Body, signal: AbortSignal) => Promise<Disposition>;
  refresh: (scope: RequestScope, signal: AbortSignal) => Promise<TicketRead | null>;
};

const copies = {
  en: {
    actions: { claim: 'Claim ticket', release: 'Release ticket', attend: 'Mark on-site', resolve: 'Resolve ticket', verify: 'Verify resolution' },
    states: { unclaimed: 'Unclaimed', assigned: 'Assigned', accepted: 'Accepted', attended: 'On-site', resolved: 'Resolved', verified: 'Verified' },
    priority: { low: 'Low priority', medium: 'Medium priority', high: 'High priority', critical: 'Critical priority' },
    reasons: { genuine_resolved: 'Issue resolved', false_alarm: 'False alarm', maintenance_needed: 'Maintenance needed', escalated_external: 'Escalated externally', authorized_activity: 'Authorized activity' },
    note: 'Action note', cancel: 'Cancel', refresh: 'Refresh ticket', offline: 'Reconnect to act on this ticket.',
    queued: 'Action queued. Ownership has not changed yet.', syncing: 'Waiting for confirmation from the ticket owner.',
    conflict: 'This ticket changed. Review the current status.', stale: 'This ticket changed. Refresh before taking another action.',
    denied: 'Ticket actions are unavailable for your current access.',
  },
  ar: {
    actions: { claim: 'استلام التذكرة', release: 'إعادة التذكرة إلى المجموعة', attend: 'تسجيل الوصول إلى الموقع', resolve: 'حل التذكرة', verify: 'التحقق من الحل' },
    states: { unclaimed: 'لم يتسلّمها أحد', assigned: 'معيّنة', accepted: 'مقبولة', attended: 'تم الوصول', resolved: 'تم الحل', verified: 'تم التحقق' },
    priority: { low: 'أولوية منخفضة', medium: 'أولوية متوسطة', high: 'أولوية عالية', critical: 'أولوية حرجة' },
    reasons: { genuine_resolved: 'تم حل المشكلة', false_alarm: 'إنذار كاذب', maintenance_needed: 'تحتاج إلى صيانة', escalated_external: 'صُعّدت إلى جهة خارجية', authorized_activity: 'نشاط مصرح به' },
    note: 'ملاحظة الإجراء', cancel: 'إلغاء', refresh: 'تحديث التذكرة', offline: 'أعد الاتصال لاتخاذ إجراء بشأن هذه التذكرة.',
    queued: 'الإجراء في قائمة الانتظار. لم تتغير المسؤولية بعد.', syncing: 'بانتظار تأكيد الجهة المسؤولة عن التذكرة.',
    conflict: 'تغيّرت هذه التذكرة. راجع حالتها الحالية.', stale: 'تغيّرت هذه التذكرة. حدّثها قبل اتخاذ إجراء آخر.',
    denied: 'إجراءات التذكرة غير متاحة وفق صلاحياتك الحالية.',
  },
};

type MobileAction = keyof typeof copies.en.actions;
type Resolution = keyof typeof copies.en.reasons;
const isMobileAction = (action: TicketTaskActionV3Body['action']): action is MobileAction =>
  Object.hasOwn(copies.en.actions, action);
const scopeParts = (scope: TicketScope) => [scope.tenantId, scope.principalId, scope.sessionId, scope.siteId, scope.registryId, scope.incidentId];
const scopeKey = (scope: TicketScope) => JSON.stringify(scopeParts(scope));

function scopedTicket(scope: TicketScope, read: TicketRead | null): Ticket | null {
  if (!read || !scopeParts(scope).every(part => part.length > 0) || scopeKey(scope) !== scopeKey(read.scope)) return null;
  const parsed = IncidentTaskStatusV3ResultSchema.safeParse(read.result);
  if (!parsed.success || !parsed.data.available) return null;
  const result = parsed.data;
  return result.tenantId === scope.tenantId && result.siteId === scope.siteId && result.registryId === scope.registryId &&
    result.incidentId === scope.incidentId ? result : null;
}

export function TicketActions(props: Props) {
  const { scope, read } = props;
  const ticket = scope && scopedTicket(scope, read);
  if (!scope || !read || !ticket) return null;
  const context = { ...scope, eventId: ticket.eventId, cycleId: ticket.task.cycleId };
  return <ScopedActions key={JSON.stringify([scopeKey(scope), context.eventId, context.cycleId])}
    {...props} origin={read} context={context} ticket={ticket} />;
}

function ScopedActions({ context, origin, ticket, pending, online, submit, refresh }: Props & {
  context: RequestScope; origin: TicketRead; ticket: Ticket;
}) {
  const { language, isRTL } = useAppLanguage();
  const copy = copies[language];
  const theme = useTheme();
  const originRef = useRef(origin);
  originRef.current = origin;
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { active.current?.abort(); }, [origin]);
  const [operation, setOperation] = useState<{ origin: TicketRead; from: Ticket; disposition: Disposition; reading?: boolean; readback?: Ticket }>();
  const current = operation?.origin === origin ? operation : undefined;
  const visible = current?.readback ?? current?.from ?? ticket;
  const [draft, setDraft] = useState<{ origin: TicketRead; action: 'release' | 'resolve'; note: string; reason?: Resolution }>();
  const form = draft?.origin === origin ? draft : undefined;
  const existing = pending && scopeKey(pending.scope) === scopeKey(context) && pending.scope.eventId === context.eventId &&
    pending.scope.cycleId === context.cycleId && pending.command.eventId === context.eventId && pending.command.cycleId === context.cycleId &&
    pending.command.expectedVersion <= visible.task.eventVersion && TicketTaskActionV3BodySchema.safeParse(pending.command).success ? pending.state : undefined;
  const blocked = Boolean(existing || (current && !current.readback));
  const disabled = !online || blocked;

  async function run(command?: TicketTaskActionV3Body) {
    if (!online || originRef.current !== origin || (active.current && !active.current.signal.aborted) || (command && disabled)) return;
    const controller = new AbortController();
    active.current = controller;
    const live = () => !controller.signal.aborted && originRef.current === origin;
    let disposition = command ? 'unknown' as Disposition : current?.disposition ?? 'unknown';
    setOperation({ origin, from: visible, disposition, reading: true });
    if (command) setDraft(undefined);
    try {
      if (command) disposition = await submit(context, command, controller.signal);
      if (!live()) return;
      const result = disposition === 'denied' || disposition === 'queued' ? null : await refresh(context, controller.signal);
      if (!live()) return;
      const fresh = scopedTicket(context, result);
      const sameTicket = fresh && fresh.eventId === context.eventId && fresh.task.cycleId === context.cycleId;
      if (result && !sameTicket) disposition = 'denied';
      const usable = sameTicket && fresh.task.eventVersion > visible.task.eventVersion ? fresh : undefined;
      setOperation({ origin, from: visible, disposition, readback: usable });
    } catch {
      if (live()) setOperation({ origin, from: visible, disposition });
    } finally {
      if (active.current === controller) active.current = undefined;
    }
  }

  function act(action: MobileAction) {
    if (disabled || !visible.actions.some(item => item.action === action)) return;
    if ((action === 'release' || action === 'resolve') && form?.action !== action) {
      setDraft({ origin, action, note: '' });
      return;
    }
    const params = visible.actions.find(item => item.action === action);
    const note = form?.action === action ? form.note.trim() : '';
    const input = TicketTaskActionV3BodySchema.safeParse({
      action, commandId: randomUUID(), eventId: context.eventId, cycleId: context.cycleId,
      expectedVersion: visible.task.eventVersion,
      ...(action !== 'claim' && action !== 'release' && params ? { evidenceRefs: params.evidenceRefs } : {}),
      ...(note ? { note } : {}),
      ...(action === 'resolve' && form?.reason ? { reasonCode: form.reason } : {}),
    });
    if (input.success) void run(input.data);
  }

  const message = current?.disposition === 'denied' ? copy.denied : existing === 'queued' || current?.disposition === 'queued' ? copy.queued :
    existing || current?.reading ? copy.syncing : current?.disposition === 'conflict' ? current.readback ? copy.conflict : copy.stale :
      current && !current.readback ? copy.syncing : !online ? copy.offline : null;
  const canRefresh = !existing && current && !current.readback && !current.reading && current.disposition !== 'denied' && current.disposition !== 'queued';
  if (current?.disposition === 'denied') return <Text accessibilityLiveRegion="polite" style={{ color: theme.color.text }}>{copy.denied}</Text>;
  return <View style={{ gap: theme.spacing.sm, direction: isRTL ? 'rtl' : 'ltr' }}>
    <Text accessibilityRole="header" style={{ color: theme.color.text }}>{copy.states[visible.task.state]}</Text>
    <Text style={{ color: theme.color.text2 }}>{copy.priority[visible.task.severity]}</Text>
    {message && <Text accessibilityLiveRegion="polite" style={{ color: theme.color.text }}>{message}</Text>}
    {visible.actions.map(({ action }) => isMobileAction(action) && (!form || form.action === action) && <SecondaryButton
      key={action} label={copy.actions[action]} onPress={() => act(action)}
      disabled={disabled || (action === 'resolve' && form?.action === action && (!form.note.trim() || !form.reason))}
      disabledHint={message ?? undefined} />)}
    {form && !blocked && <>
      <TextInput accessibilityLabel={copy.note} placeholder={copy.note} value={form.note} maxLength={2000} multiline
        editable={online} onChangeText={note => setDraft({ ...form, note })}
        style={{ minHeight: theme.touch.minimum, color: theme.color.text, borderColor: theme.color.border, borderWidth: 1, padding: theme.spacing.sm }} />
      {form.action === 'resolve' && (Object.keys(copy.reasons) as Resolution[]).map(reason => <SecondaryButton key={reason}
        label={copy.reasons[reason]} disabled={!online || form.reason === reason} onPress={() => setDraft({ ...form, reason })} />)}
      <SecondaryButton label={copy.cancel} onPress={() => setDraft(undefined)} />
    </>}
    {canRefresh && <SecondaryButton label={copy.refresh} onPress={() => { void run(); }} disabled={!online} disabledHint={copy.offline} />}
  </View>;
}

'use client';
import { useEffect, useRef, useState } from 'react';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { readStaffFollowUpChoices, type StaffFollowUpChoices } from './staff-follow-up-client';

type FollowUp = NonNullable<ResponsePolicyV1['followUp']>;
type Props = { scope: string; policy: ResponsePolicyV1; canEdit: boolean; onChange: (followUp: FollowUp | undefined) => void;
  onAvailability: (key: string, choices: StaffFollowUpChoices['items'] | null) => void };
export function StaffFollowUpChoices({ scope, policy, canEdit, onChange, onAvailability }: Props) {
  const requestKey = JSON.stringify({ ...policy, followUp: undefined });
  const [query, setQuery] = useState(''), [queryText, setQueryText] = useState(''), [cursor, setCursor] = useState<string | undefined>();
  const [loaded, setLoaded] = useState<{ key: string; data: StaffFollowUpChoices } | null>(null), [error, setError] = useState(false);
  const [workflowId, setWorkflowId] = useState(policy.followUp?.workflowId ?? ''), [ownerId, setOwnerId] = useState(policy.followUp?.ownerId ?? ''), [backupId, setBackupId] = useState(policy.followUp?.backupId ?? '');
  const [acceptance, setAcceptance] = useState(policy.followUp?.acceptanceDueMs === undefined ? '' : String(policy.followUp.acceptanceDueMs / 1000));
  const [attendance, setAttendance] = useState(policy.followUp?.attendanceDueMs === undefined ? '' : String(policy.followUp.attendanceDueMs / 1000));
  const [reminder, setReminder] = useState(policy.followUp?.reminderMs === undefined ? '' : String(policy.followUp.reminderMs / 1000));
  const [verificationRequired, setVerificationRequired] = useState(policy.followUp?.verificationRequired ?? true);
  const callback = useRef(onAvailability); callback.current = onAvailability;
  const key = JSON.stringify([scope, requestKey, query, cursor]);
  useEffect(() => {
    const controller = new AbortController(); setLoaded(null); setError(false); callback.current(requestKey, null);
    void Promise.resolve().then(()=>readStaffFollowUpChoices(scope, JSON.parse(requestKey) as ResponsePolicyV1, query, cursor, controller.signal)).then(data => {
      if (!controller.signal.aborted) { setLoaded({ key, data }); callback.current(requestKey, data.items); }
    }).catch(() => { if (!controller.signal.aborted) { setError(true); callback.current(requestKey, null); } });
    return () => controller.abort();
  }, [scope, requestKey, query, cursor, key]);
  const data = loaded?.key === key ? loaded.data : null, workflow = data?.items.find(item => item.workflowId === workflowId);
  const currentWorkflow = data?.items.find(item => item.workflowId === policy.followUp?.workflowId && item.revision === policy.followUp?.taskPolicyRevision);
  const staffLabel = (id: string) => currentWorkflow?.principals.find(item => item.id === id)?.label ?? 'Staff name unavailable';
  const milliseconds = (value: string) => {
    if (!value.trim()) return undefined;
    const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(value);
    return match ? Number(match[1]) * 1000 + Number(((match[2] ?? '') + '000').slice(0, 3)) : NaN;
  };
  const values = [acceptance, attendance, reminder].map(milliseconds);
  const validTimes = values.every(value => value === undefined || Number.isSafeInteger(value) && value > 0 && value <= 86400000);
  const valid = verificationRequired && !!workflow && workflow.principals.some(item => item.id === ownerId) && (!backupId || workflow.acceptanceDueMs !== undefined && backupId !== ownerId && workflow.principals.some(item => item.id === backupId)) && validTimes &&
    (values[0] === undefined || values[0] === workflow.acceptanceDueMs) && (values[1] === undefined || values[1] === workflow.attendanceDueMs) && (values[2] === undefined || values[2] === workflow.reminderMs);
  return <section aria-label="Staff follow-up"><h3>Staff follow-up</h3>
    {policy.followUp && <p>Current task policy revision: {policy.followUp.taskPolicyRevision}; responsible staff: {staffLabel(policy.followUp.ownerId)}{policy.followUp.backupId ? `; backup: ${staffLabel(policy.followUp.backupId)}` : ''}.</p>}
    <label>Find staff <input maxLength={100} value={queryText} onChange={event => setQueryText(event.target.value)} /></label>
    <button type="button" onClick={() => { setQuery(queryText.trim()); setCursor(undefined); }}>Search staff</button>
    {error && <p role="status">Staff choices are unavailable. Narrow the staff search or try again. Existing settings are preserved.</p>}
    {data?.principalSearchLimited && <p role="status">Staff results are limited. Search by name to find more people.</p>}
    <label>Existing task workflow <select value={workflowId} disabled={!canEdit || !data} onChange={event => { const selected = data?.items.find(item => item.workflowId === event.target.value); setWorkflowId(event.target.value); setOwnerId(''); setBackupId(''); setAcceptance(selected?.acceptanceDueMs === undefined ? '' : String(selected.acceptanceDueMs / 1000)); setAttendance(selected ? String(selected.attendanceDueMs / 1000) : ''); setReminder(selected?.reminderMs === undefined ? '' : String(selected.reminderMs / 1000)); }}><option value="">Choose workflow</option>{data?.items.map(item => <option key={item.workflowId} value={item.workflowId}>{item.name}</option>)}</select></label>
    {data?.nextCursor && <button type="button" onClick={() => setCursor(data.nextCursor ?? undefined)}>More workflows</button>}
    {cursor && <button type="button" onClick={() => setCursor(undefined)}>First workflows</button>}
    <label>Responsible staff <select value={ownerId} disabled={!canEdit || !workflow} onChange={event => setOwnerId(event.target.value)}><option value="">Choose staff</option>{workflow?.principals.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <label>Backup staff <select value={backupId} disabled={!canEdit || !workflow?.acceptanceDueMs} onChange={event => setBackupId(event.target.value)}><option value="">No backup</option>{workflow?.principals.filter(item => item.id !== ownerId).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    {[['Acceptance due (seconds)', acceptance, setAcceptance], ['Attendance due (seconds)', attendance, setAttendance], ['Reminder interval (seconds)', reminder, setReminder]].map(([label, value, set]) => <label key={label as string}>{label as string}<input type="number" min="0.001" max="86400" step="0.001" value={value as string} disabled={!canEdit} onChange={event => (set as (value: string) => void)(event.target.value)} /></label>)}
    <p>Times come from the selected task workflow. Change the workflow policy to use different times.</p>
    <label><input type="checkbox" checked={verificationRequired} disabled={!canEdit} onChange={event => setVerificationRequired(event.target.checked)} />Independent verification required</label>
    {!verificationRequired && <p role="status">Independent verification is required for staff tasks.</p>}
    <button type="button" disabled={!canEdit || !valid} onClick={() => { if (!workflow || !valid) return; onChange({ workflow: 'operations_ledger', workflowId: workflow.workflowId, taskPolicyRevision: workflow.revision, ownerId, ...(backupId ? { backupId } : {}), ...(values[0] === undefined ? {} : { acceptanceDueMs: values[0] }), ...(values[1] === undefined ? {} : { attendanceDueMs: values[1] }), ...(values[2] === undefined ? {} : { reminderMs: values[2] }), verificationRequired }); }}>Apply staff settings</button>
    {policy.followUp && <button type="button" disabled={!canEdit} onClick={() => onChange(undefined)}>Remove staff settings</button>}
    <p>Changes take effect when the policy is saved and supported execution is available.</p>
  </section>;
}

// Only project fields this screen displays; the owner remains authoritative for decisions.
type Severity = 'low' | 'medium' | 'high' | 'critical';
type Notification = { occasion: 'initial' | 'escalation' | 'reminder' | 'resolution'; status: 'pending' | 'sent' | 'failed' | 'suppressed' | 'unknown' };
export type PolicyResultFact = { id: string; eventName: string; sourceAt: number; originalSeverity?: Severity; assurance?: 'producer_reported_unverified' | 'producer_reported_bounded' };
export type PolicyResultDisplay = { decisionId: string; policyName: string; occurredAt: number; ownerDecision: boolean; orderUncertain: boolean; severity?: Severity; notification?: Notification; facts: PolicyResultFact[] };
type RecordValue = Record<string, unknown>;
const record = (v: unknown): RecordValue | null => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as RecordValue : null;
const nonempty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const timestamp = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && Number.isFinite(new Date(v).getTime());
const severity = (v: unknown): v is Severity => typeof v === 'string' && ['low', 'medium', 'high', 'critical'].includes(v);
const notification = (v: unknown): v is Notification => { const n = record(v); return Boolean(n && Object.keys(n).length === 2 && typeof n.occasion === 'string' && ['initial', 'escalation', 'reminder', 'resolution'].includes(n.occasion) && typeof n.status === 'string' && ['pending', 'sent', 'failed', 'suppressed', 'unknown'].includes(n.status)); };

export function projectPolicyResults(incident: RecordValue, incidentId: string): { results: PolicyResultDisplay[]; unavailable: boolean } {
  const input = incident.policyResponses ?? (incident.policyResponse == null ? undefined : [incident.policyResponse]);
  if (input == null) return { results: [], unavailable: false };
  if (!Array.isArray(input) || input.length > 64) return { results: [], unavailable: true };
  const results: PolicyResultDisplay[] = [];
  const decisions = new Set<string>();
  for (const value of input) {
    const row = record(value);
    if (!row || row.version !== 1 || !nonempty(row.decisionId) || !nonempty(row.policyName) || !timestamp(row.occurredAt) ||
      (row.occurredAtAuthority !== undefined && row.occurredAtAuthority !== 'owner_decision') || (row.severity !== undefined && !severity(row.severity)) || (row.notification !== undefined && !notification(row.notification)) ||
      !Array.isArray(row.incidentIds) || row.incidentIds.length > 64 || !row.incidentIds.every(nonempty) || new Set(row.incidentIds).size !== row.incidentIds.length || !row.incidentIds.includes(incidentId) || !Array.isArray(row.facts) || row.facts.length < 1 || row.facts.length > 64 || decisions.has(row.decisionId)) {
      return { results: [], unavailable: true };
    }
    decisions.add(row.decisionId);
    const facts: PolicyResultFact[] = [];
    const factIds = new Set<string>();
    let orderUncertain = false;
    for (const value of row.facts) {
      const fact = record(value);
      if (!fact || !nonempty(fact.id) || !nonempty(fact.incidentId) || !row.incidentIds.includes(fact.incidentId) ||
        !nonempty(fact.eventName) || !timestamp(fact.sourceAt) || factIds.has(fact.id) ||
        (fact.sourceTimeAssurance !== undefined && fact.sourceTimeAssurance !== 'producer_reported_unverified' && fact.sourceTimeAssurance !== 'producer_reported_bounded') || (fact.originalSeverity !== undefined && !severity(fact.originalSeverity))) {
        return { results: [], unavailable: true };
      }
      factIds.add(fact.id);
      if (fact.sourceTimeAssurance !== undefined) orderUncertain = true;
      if (fact.incidentId === incidentId) facts.push({ id: fact.id, eventName: fact.eventName, sourceAt: fact.sourceAt, assurance: fact.sourceTimeAssurance as PolicyResultFact['assurance'], originalSeverity: fact.originalSeverity as Severity | undefined });
    }
    results.push({ decisionId: row.decisionId, policyName: row.policyName, occurredAt: row.occurredAt, ownerDecision: row.occurredAtAuthority === 'owner_decision', orderUncertain, severity: row.severity as Severity | undefined, notification: row.notification as Notification | undefined, facts });
  }
  return { results, unavailable: false };
}

'use client';

import * as React from 'react';
import { useLocale } from 'next-intl';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { ledgerTerm } from './ledger-presentation';
import {
  AlertTriangle,
  BadgeCheck,
  CalendarClock,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  DoorOpen,
  ExternalLink,
  FileText,
  Fingerprint,
  Gauge,
  LockKeyhole,
  MapPinned,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { listWorkflows, type WorkflowPage } from '@/components/supervision/supervision-client';
import {
  OPERATIONS_CAMERA_CAPABILITY_WRITE_ACCESS,
  OPERATIONS_CONTEXT_WRITE_ACCESS,
  OPERATIONS_EVENT_REVIEW_ACCESS,
  OPERATIONS_REPORT_RUN_ACCESS,
  hasAccess,
} from '@/lib/access-control';
import {
  acknowledgeOperationsRoleQueue,
  prepareRoleQueueAck,
  readOperationsRoleQueue,
  type OperationsRoleQueueItem,
  createOperationsContext,
  createOperationsReport,
  createOperationsRuleInstance,
  clearOperationsDecision,
  clearOperationsTask,
  decideOperationsException,
  prepareOperationsDecision,
  prepareOperationsTask,
  prepareOperationsTaskPolicy,
  readOperationsTaskCapabilities,
  readOperationsTaskAssignees,
  readLinkedIncidentEvent,
  readOperationsException,
  readLinkedTaskCapabilities,
  readPendingOperationsTask,
  readOperationsTaskPolicy,
  readOperationsTenantRoles,
  saveOperationsTaskPolicy,
  sendOperationsTask,
  sendLinkedOperationsTask,
  OperationsLedgerRequestError,
  listOperationsAreaCameraMappings,
  listOperationsAreas,
  listOperationsCameraCapabilities,
  listOperationsContexts,
  listOperationsEvidenceHealth,
  listOperationsExceptions,
  listOperationsRuleInstances,
  listOperationsRuleTemplates,
  updateOperationsCameraCapability,
  type OperationsArea,
  type OperationsAreaCameraMapping,
  type OperationsCameraCapability,
  type OperationsContext,
  type OperationsEvidenceHealth,
  type OperationsLedgerEvent,
  type OperationsTaskAction,
  type OperationsTaskCapabilities,
  type OperationsTaskPolicy,
  type OperationsTaskWorkflow,
  type OperationsReport,
  type OperationsRule,
  type OperationsRuleTemplate,
} from '@/lib/operations-ledger';
import { opsLedgerCopy as opsCopy } from '@/lib/operations-ledger-copy';
import { cn } from '@/lib/utils';

type LedgerData = {
  exceptions: OperationsLedgerEvent[];
  areas: OperationsArea[];
  ruleTemplates: OperationsRuleTemplate[];
  ruleInstances: OperationsRule[];
  contexts: OperationsContext[];
  capabilities: OperationsCameraCapability[];
  mappings: OperationsAreaCameraMapping[];
  evidenceHealth: Array<{
    id: string;
    siteId: string;
    cameraId: string;
    evidenceHealth: OperationsEvidenceHealth;
    updatedAt?: string;
  }>;
};

const emptyData: LedgerData = {
  exceptions: [],
  areas: [],
  ruleTemplates: [],
  ruleInstances: [],
  contexts: [],
  capabilities: [],
  mappings: [],
  evidenceHealth: [],
};

const decisionActions = [
  { id: 'assigned_action', label: 'Assign Action', ar: 'إسناد إجراء' },
  { id: 'incident_locked', label: 'Lock Incident', ar: 'قفل الحادث' },
  { id: 'authorized', label: 'Mark Authorized', ar: 'تحديد كمصرح به' },
  { id: 'resolved', label: 'Resolve', ar: 'حل' },
  { id: 'false_alert', label: 'False Alert', ar: 'تنبيه خاطئ' },
] as const;

const reportSectionOptions = [
  { id: 'exceptions', label: opsCopy.openExceptions },
  { id: 'resolved', label: opsCopy.resolvedExceptions },
  { id: 'evidence_health', label: opsCopy.evidenceIssues },
  { id: 'rule_performance', label: opsCopy.rulePerformance },
  { id: 'billing_pending', label: opsCopy.billingPending },
] as const;

const contextTypeOptions = [
  { id: 'shift', label: opsCopy.contextTypeShift },
  { id: 'room_booking', label: opsCopy.contextTypeRoomBooking },
  { id: 'active_shoot', label: opsCopy.contextTypeActiveShoot },
  { id: 'maintenance_override', label: opsCopy.contextTypeMaintenanceOverride },
  { id: 'cash_handover_window', label: opsCopy.contextTypeCashHandoverWindow },
] as const;

type ReportSectionId = (typeof reportSectionOptions)[number]['id'];

type ReportOptions = {
  areaId: string;
  from: string;
  to: string;
  sections: ReportSectionId[];
};

const LedgerCameraNames = React.createContext<ReadonlyMap<string, string>>(new Map());

function useLedgerLabels() {
  const locale = useLocale();
  const cameraNames = React.useContext(LedgerCameraNames);
  return {
    term: (value?: string) => ledgerTerm(value, locale),
    areaDisplayName: (area?: Pick<OperationsArea, 'name'> | null, _fallback?: string) =>
      displayResourceName(area?.name, 'area', locale),
    cameraDisplayName: (cameraId?: string | null, context?: { area?: Pick<OperationsArea, 'name'> | null; cameraName?: string | null }) =>
      displayResourceName(context?.cameraName ?? cameraNames.get(cameraId ?? ''), 'camera', locale),
  };
}

const setupEditorPanelClass = 'grid gap-3 rounded-md border border-border bg-muted/30 p-3';
const formFieldClass =
  'border-input bg-background text-foreground h-9 rounded-md border px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';

function statusTone(status?: string) {
  if (
    status === 'strong' ||
    status === 'ready' ||
    status === 'resolved' ||
    status === 'authorized'
  ) {
    return 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/30 dark:text-emerald-200';
  }
  if (
    status === 'weak' ||
    status === 'open' ||
    status === 'not_configured' ||
    status === 'evidence_weak' ||
    status === 'incident_locked'
  ) {
    return 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-200';
  }
  return 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200';
}

function formatDateTime(value?: string) {
  if (!value) return '-';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '-';
  return date.toLocaleString();
}

function formatTime(value?: string) {
  if (!value) return '-';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '-';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function toDateTimeLocal(value: Date) {
  const offsetMs = value.getTimezoneOffset() * 60 * 1000;
  return new Date(value.getTime() - offsetMs).toISOString().slice(0, 16);
}

function fromDateTimeLocal(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function isOpenException(event: OperationsLedgerEvent) {
  return ['new', 'open', 'reviewing', 'under_review', 'assigned_action'].includes(event.status);
}

function contextState(context: OperationsContext) {
  const now = Date.now();
  const starts = Date.parse(context.startsAt);
  const ends = Date.parse(context.endsAt);
  if (Number.isFinite(starts) && starts > now) return 'scheduled';
  if (Number.isFinite(starts) && Number.isFinite(ends) && starts <= now && ends >= now) {
    return 'active';
  }
  if (Number.isFinite(ends) && ends < now) return 'expired';
  return 'configured';
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="border-border bg-muted/20 rounded-md border px-4 py-8 text-center">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-muted-foreground mx-auto mt-2 max-w-md text-sm leading-6">{message}</p>
    </div>
  );
}

function Metric({
  label,
  value,
  icon: Icon,
  tone,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'blue' | 'amber' | 'rose' | 'emerald';
  sub?: string;
}) {
  const toneClass = {
    blue: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-200',
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-200',
    rose: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200',
    emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200',
  }[tone];
  return (
    <div className="border-border bg-card rounded-md border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-muted-foreground text-sm font-medium">{label}</div>
          <div className="mt-2 text-2xl font-semibold tracking-normal">{value}</div>
          {sub ? <div className="text-muted-foreground mt-1 text-xs">{sub}</div> : null}
        </div>
        <span className={cn('rounded-md p-2', toneClass)}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}

function ProofBadge({ event }: { event: OperationsLedgerEvent }) {
  const { term } = useLedgerLabels();
  const locale = useLocale();
  const status = event.evidenceHealth?.status;
  if (!status) return <p>{locale.startsWith('ar') ? 'صحة الأدلة غير متاحة.' : 'Evidence health unavailable.'}</p>;
  return (
    <div className="flex flex-col gap-1">
      <Badge className={statusTone(status)} variant="outline">
        {term(status)}
      </Badge>
      <span className="text-muted-foreground text-xs">
        {event.evidenceHealth?.message ?? 'Evidence health not audited yet'}
      </span>
    </div>
  );
}

export function OperationsLedgerWorkspace({ linkedEvent }: { linkedEvent?: { id: string; scope: string; tenant: string; siteId: string } } = {}) {
  const locale = useLocale();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const [data, setData] = React.useState<LedgerData>(emptyData);
  const [linkedData, setLinkedData] = React.useState<OperationsLedgerEvent | null>(null);
  const [linkedError, setLinkedError] = React.useState(false);
  const [linkedRevision, setLinkedRevision] = React.useState(0);
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [selectedExceptionId, setSelectedExceptionId] = React.useState<string | null>(null);
  const [selectedAreaId, setSelectedAreaId] = React.useState<string | undefined>();
  const [detailOpen, setDetailOpen] = React.useState(false);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [report, setReport] = React.useState<OperationsReport | null>(null);
  const [reportLoading, setReportLoading] = React.useState(false);
  const [decisionLoading, setDecisionLoading] = React.useState<string | null>(null);
  const [taskCapabilities, setTaskCapabilities] = React.useState<OperationsTaskCapabilities | null>(null);
  const [taskLoading, setTaskLoading] = React.useState(false);
  const [pendingTask, setPendingTask] = React.useState<ReturnType<typeof readPendingOperationsTask>>(null);
  const [actionMessage, setActionMessage] = React.useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const canWriteContext = hasAccess(access, OPERATIONS_CONTEXT_WRITE_ACCESS);
  const canWriteCapability = hasAccess(access, OPERATIONS_CAMERA_CAPABILITY_WRITE_ACCESS);
  const canReviewEvents = hasAccess(access, OPERATIONS_EVENT_REVIEW_ACCESS);
  const canRunReport = hasAccess(access, OPERATIONS_REPORT_RUN_ACCESS);
  const canAdminOperations = hasAccess(access, {
    any: [
      'operations.rules.write',
      'operations.rules.publish',
      'operations.identity.write',
      'operations.camera_capability.write',
    ],
  });

  const selectedException = linkedEvent ? (linkedData?.id === linkedEvent.id ? linkedData : null) :
    data.exceptions.find((event) => event.id === selectedExceptionId) ?? null;
  const selectedArea = data.areas.find((area) => area.id === selectedAreaId) ?? data.areas[0];
  const siteId = selectedArea?.siteId ?? data.exceptions[0]?.siteId ?? data.contexts[0]?.siteId;

  const openExceptions = data.exceptions.filter(isOpenException);
  const dueToday = openExceptions.filter((event) => {
    const date = new Date(event.occurredAt);
    const today = new Date();
    return (
      date.getFullYear() === today.getFullYear() &&
      date.getMonth() === today.getMonth() &&
      date.getDate() === today.getDate()
    );
  });
  const evidenceIssues = data.exceptions.filter(
    (event) => event.evidenceHealth?.status && event.evidenceHealth.status !== 'strong',
  );
  const missingFinancialBasis = data.exceptions.filter(
    (event) => event.financialBasisStatus === 'not_configured',
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Each of these sections may be individually unavailable, and the page is still usable
      // without them. It is NOT usable while pretending they came back empty, so every swallowed
      // failure is counted and reported in the banner below.
      let failedSections = 0;
      const safe = async <T,>(section: string, promise: Promise<T>, fallback: T) => {
        try {
          return await promise;
        } catch (sectionError) {
          failedSections += 1;
          console.warn(`[Operations Ledger] ${section} load failed`, sectionError);
          return fallback;
        }
      };
      const [
        exceptions,
        areas,
        ruleTemplates,
        ruleInstances,
        contexts,
        capabilities,
        mappings,
        evidenceHealth,
      ] = await Promise.all([
        listOperationsExceptions({ limit: '100' }),
        safe('areas', listOperationsAreas(), []),
        safe('ruleTemplates', listOperationsRuleTemplates(), []),
        safe('ruleInstances', listOperationsRuleInstances(), []),
        safe('contexts', listOperationsContexts(), []),
        safe('cameraCapabilities', listOperationsCameraCapabilities(), []),
        safe('areaCameraMappings', listOperationsAreaCameraMappings(), []),
        safe('evidenceHealth', listOperationsEvidenceHealth(), []),
      ]);
      setData({
        exceptions,
        areas,
        ruleTemplates,
        ruleInstances,
        contexts,
        capabilities,
        mappings,
        evidenceHealth,
      });
      setSelectedExceptionId((current) => current ?? exceptions[0]?.id ?? null);
      setSelectedAreaId((current) => current ?? areas[0]?.id);
      if (failedSections > 0) {
        setError(locale.startsWith('ar') ? 'تعذر تحميل بعض بيانات سجل العمليات. حدّث الصفحة للمحاولة مجدداً.' : 'Some Operations Ledger data could not be loaded. Refresh to try again.');
      }
    } catch (err) {
      console.warn('[Operations Ledger] Load failed', err);
      setError(locale.startsWith('ar') ? 'تعذر تحميل بعض بيانات سجل العمليات. حدّث الصفحة للمحاولة مجدداً.' : 'Some Operations Ledger data could not be loaded. Refresh to try again.');
    } finally {
      setLoading(false);
    }
  }, [locale]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!linkedEvent) return;
    const controller = new AbortController();
    setLinkedData(null); setLinkedError(false); setDetailOpen(false); setTaskCapabilities(null);
    void readLinkedIncidentEvent(linkedEvent.scope, linkedEvent.id, linkedEvent.tenant, linkedEvent.siteId, controller.signal)
      .then(event => { if (!controller.signal.aborted) { setLinkedData(event); setSelectedExceptionId(event.id); setDetailOpen(true); } })
      .catch(() => { if (!controller.signal.aborted) setLinkedError(true); });
    return () => controller.abort();
  }, [linkedEvent?.scope, linkedEvent?.id, linkedEvent?.tenant, linkedEvent?.siteId, linkedRevision]);


  React.useEffect(() => {
    let active = true;
    setTaskCapabilities(null);
    try { setPendingTask(selectedException ? readPendingOperationsTask(selectedException, linkedEvent?.scope) : null); }
    catch { setPendingTask(null); }
    const controller = new AbortController();
    if (detailOpen && canReviewEvents && selectedException && selectedExceptionId === selectedException.id) {
      const read = linkedEvent ? readLinkedTaskCapabilities(linkedEvent.scope, selectedException.id, controller.signal) : readOperationsTaskCapabilities(selectedExceptionId);
      void read.then(value => { if (active) setTaskCapabilities(value ?? { available: false, actions: [] }); })
        .catch(() => { if (active) setTaskCapabilities({ available: false, actions: [] }); });
    }
    return () => { active = false; controller.abort(); };
  }, [detailOpen, canReviewEvents, selectedExceptionId, selectedException, linkedEvent?.scope]);

  async function applyDecision(decision: string) {
    if (!selectedException) return;
    setDecisionLoading(decision);
    setActionMessage(null);
    try {
      const outcome = await decideOperationsException(selectedException.id, prepareOperationsDecision(selectedException, decision));
      if (!outcome) throw new Error('Decision was not applied.');
      clearOperationsDecision(selectedException);
      await load();
      setDetailOpen(false);
      setActionMessage({ tone: 'success', text: opsCopy.actionSaved });
    } catch (error) {
      if (error instanceof OperationsLedgerRequestError && error.status === 409) {
        clearOperationsDecision(selectedException);
        await load();
      }
      setActionMessage({ tone: 'error', text: locale.startsWith('ar') ? 'تعذر حفظ القرار. أعد المحاولة وراجع القرار المحفوظ قبل المتابعة.' : 'The decision could not be saved. Try again and check the saved decision before continuing.' });
    } finally {
      setDecisionLoading(null);
    }
  }

  async function applyTask(action: OperationsTaskAction, assigneeId: string, evidenceRefs: Record<string, string>, retry = false) {
    if (!selectedException) return;
    setTaskLoading(true); setActionMessage(null);
    try {
      const body = retry ? readPendingOperationsTask(selectedException, linkedEvent?.scope) : prepareOperationsTask(selectedException, action, action === 'assign' ? assigneeId.trim() : undefined,
        action === 'resolve' || action === 'verify' ? evidenceRefs : undefined, linkedEvent?.scope);
      if (!body) throw new Error('Pending task action is unavailable.');
      const outcome = linkedEvent ? await sendLinkedOperationsTask(linkedEvent.scope, selectedException.id, body) : await sendOperationsTask(selectedException.id, body);
      if (!mounted.current) return;
      if (!outcome) throw new Error('Task action was not applied.');
      clearOperationsTask(selectedException, linkedEvent?.scope);
      setPendingTask(null);
      await load();
      if (linkedEvent) setLinkedRevision(value => value + 1);
      setActionMessage({ tone: 'success', text: opsCopy.actionSaved });
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof OperationsLedgerRequestError && error.status === 409) {
        clearOperationsTask(selectedException, linkedEvent?.scope); setPendingTask(null); await load();
        if (linkedEvent && mounted.current) setLinkedRevision(value => value + 1);
      }
      else { try { setPendingTask(readPendingOperationsTask(selectedException, linkedEvent?.scope)); } catch { setPendingTask(null); } }
      setActionMessage({ tone: 'error', text: locale.startsWith('ar') ? 'تعذر حفظ الإجراء. راجع الحالة قبل إعادة المحاولة.' : 'The task action could not be saved. Check its state before retrying.' });
    } finally { if (mounted.current) setTaskLoading(false); }
  }

  async function generateReport(options?: ReportOptions) {
    if (!siteId) return;
    setReportOpen(true);
    setReportLoading(true);
    setActionMessage(null);
    try {
      const now = new Date();
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      setReport(
        await createOperationsReport({
          siteId,
          from: options?.from ? fromDateTimeLocal(options.from) : from.toISOString(),
          to: options?.to ? fromDateTimeLocal(options.to) : now.toISOString(),
          areaIds: options?.areaId && options.areaId !== 'all' ? [options.areaId] : [],
          sections:
            options?.sections && options.sections.length > 0
              ? options.sections
              : reportSectionOptions.map((section) => section.id),
        }),
      );
      setActionMessage({ tone: 'success', text: opsCopy.actionSaved });
    } catch {
      setActionMessage({ tone: 'error', text: locale.startsWith('ar') ? 'تعذر إنشاء تقرير سجل العمليات. أعد المحاولة بعد التحقق من الموقع والفترة.' : 'The Operations Ledger report could not be created. Check the site and period, then try again.' });
    } finally {
      setReportLoading(false);
    }
  }

  return (
    <LedgerCameraNames.Provider value={new Map(data.capabilities.flatMap((camera) => camera.cameraName ? [[camera.cameraId, camera.cameraName] as const] : []))}>
    <main className="bg-background text-foreground min-h-screen">
      <div className="mx-auto flex w-full max-w-[1560px] flex-col gap-4 px-4 py-4 lg:px-6">
        <section className="border-border flex flex-col gap-4 border-b pb-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-4xl">
            <div className="text-muted-foreground flex items-center gap-2 text-sm font-medium">
              <ClipboardList className="h-4 w-4" />
              <span>{opsCopy.operationsLedger}</span>
            </div>
            <h1 className="mt-2 text-2xl font-semibold tracking-normal lg:text-3xl">
              {opsCopy.dailyExceptionReview}
            </h1>
            <p className="text-muted-foreground mt-2 text-sm leading-6">
              {opsCopy.operationalExceptionsEvidenceStrengthAndReview}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={cn('mr-2 h-4 w-4', loading && 'animate-spin')} />
              {opsCopy.refresh}
            </Button>
            <Button asChild variant="outline">
              <Link href="/admin/tools/drawing">
                <MapPinned className="mr-2 h-4 w-4" />
                {opsCopy.drawingTool}
              </Link>
            </Button>
            <Button onClick={() => void generateReport()} disabled={!canRunReport || !siteId}>
              <FileText className="mr-2 h-4 w-4" />
              {opsCopy.generateReport}
            </Button>
          </div>
        </section>

        {error ? (
          <div className="rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        ) : null}
        {actionMessage ? (
          <div
            className={cn(
              'rounded-md border px-4 py-3 text-sm',
              actionMessage.tone === 'success'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-rose-300 bg-rose-50 text-rose-800',
            )}
          >
            {actionMessage.text}
          </div>
        ) : null}

        <section className="grid gap-3 md:grid-cols-4">
          <Metric
            label={opsCopy.openExceptions}
            value={openExceptions.length}
            icon={AlertTriangle}
            tone="rose"
            sub={loading ? opsCopy.loadingQueue : 'Awaiting human decision'}
          />
          <Metric
            label={opsCopy.dueToday}
            value={dueToday.length}
            icon={CalendarClock}
            tone="amber"
            sub="Current review workload"
          />
          <Metric
            label={opsCopy.evidenceNeedsReview}
            value={evidenceIssues.length}
            icon={Camera}
            tone="amber"
            sub="Weak or warning proof quality"
          />
          <Metric
            label={opsCopy.financialBasis}
            value={
              missingFinancialBasis.length ? `${missingFinancialBasis.length} missing` : 'No gaps'
            }
            icon={FileText}
            tone={missingFinancialBasis.length ? 'amber' : 'emerald'}
            sub="No amounts without rates or integrations"
          />
        </section>

        <Tabs defaultValue="today" className="space-y-4">
          <TabsList className="grid w-full max-w-3xl grid-cols-5">
            <TabsTrigger value="today">{opsCopy.today}</TabsTrigger>
            <TabsTrigger value="exceptions">{opsCopy.exceptions}</TabsTrigger>
            <TabsTrigger value="setup">{opsCopy.setup}</TabsTrigger>
            <TabsTrigger value="reports">{opsCopy.reports}</TabsTrigger>
            <TabsTrigger value="security">{opsCopy.securityIam}</TabsTrigger>
          </TabsList>

          <TabsContent value="today" className="space-y-4">
            <RoleQueuePanel key={`${access?.tenant?.realm ?? ''}:${access?.principalIds?.[0] ?? ''}:${canReviewEvents}`} enabled={canReviewEvents} actor={access?.principalIds?.[0]} />
            <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
              <ExceptionQueue
                exceptions={data.exceptions}
                areas={data.areas}
                loading={loading}
                canReview={canReviewEvents}
                onReview={(event) => {
                  setSelectedExceptionId(event.id);
                  setDetailOpen(true);
                }}
              />
              <DailyRightRail
                contexts={data.contexts}
                rules={data.ruleInstances}
                evidenceHealth={data.evidenceHealth}
                templates={data.ruleTemplates}
              />
            </section>
          </TabsContent>

          <TabsContent value="exceptions" className="space-y-4">
            <section className="border-border bg-card rounded-md border">
              <div className="border-border flex flex-col gap-3 border-b p-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-base font-semibold">{opsCopy.exceptionExplorer}</h2>
                  <p className="text-muted-foreground text-sm">
                    {opsCopy.searchFilterAndReviewOperationalExceptions}
                  </p>
                </div>
                <div className="border-border text-muted-foreground flex h-10 min-w-[280px] items-center gap-2 rounded-md border px-3 text-sm">
                  <Search className="h-4 w-4" />
                  {opsCopy.searchExceptionsAreasRules}
                </div>
              </div>
              <ExceptionTable
                exceptions={data.exceptions}
                areas={data.areas}
                canReview={canReviewEvents}
                onReview={(event) => {
                  setSelectedExceptionId(event.id);
                  setDetailOpen(true);
                }}
              />
            </section>
          </TabsContent>

          <TabsContent value="setup" className="space-y-4">
            <SetupWorkspace
              areas={data.areas}
              selectedArea={selectedArea}
              onSelectArea={setSelectedAreaId}
              mappings={data.mappings}
              contexts={data.contexts}
              templates={data.ruleTemplates}
              rules={data.ruleInstances}
              evidenceHealth={data.evidenceHealth}
              capabilities={data.capabilities}
              canWriteContext={canWriteContext}
              canWriteCapability={canWriteCapability}
              canAdminOperations={canAdminOperations}
              accessLoading={accessLoading}
              onReload={load}
              onActionMessage={setActionMessage}
            />
          </TabsContent>

          <TabsContent value="reports" className="space-y-4">
            <ReportsPanel
              canRunReport={canRunReport}
              siteId={siteId}
              report={report}
              loading={reportLoading}
              areas={data.areas}
              selectedAreaId={selectedArea?.id}
              onGenerate={(options) => void generateReport(options)}
            />
          </TabsContent>

          <TabsContent value="security" className="space-y-4">
            <SecurityPanel canAdminOperations={canAdminOperations} />
            <TaskPolicyPanel tenant={access?.tenant?.realm} actor={access?.principalIds?.[0]} enabled={hasAccess(access, { rolesAll: ['admin'], all: ['operations.rules.write'] })} />
          </TabsContent>
        </Tabs>
      </div>

      {linkedEvent && linkedError && <p role="alert">{locale.startsWith('ar') ? 'سياق الاستجابة غير متاح.' : 'Staff response is unavailable.'}</p>}
      <ExceptionDetailSheet
        key={JSON.stringify([linkedEvent?.scope, access, selectedException?.id])}
        open={detailOpen}
        manualReview={Boolean(linkedEvent)}
        onOpenChange={setDetailOpen}
        event={selectedException}
        area={data.areas.find((item) => item.id === selectedException?.areaId)}
        rule={data.ruleInstances.find((item) => item.id === selectedException?.ruleId)}
        onDecision={applyDecision}
        decisionLoading={decisionLoading}
        canReview={canReviewEvents}
        canDecide={canReviewEvents && !linkedEvent && !selectedException?.i5Managed}
        taskCapabilities={taskCapabilities}
        taskScope={linkedEvent?.scope}
        taskLoading={taskLoading}
        pendingTask={pendingTask}
        onTask={applyTask}
      />
      <ReportSheet
        open={reportOpen}
        onOpenChange={setReportOpen}
        report={report}
        loading={reportLoading}
      />
    </main>
    </LedgerCameraNames.Provider>
  );
}

function ExceptionQueue({
  exceptions,
  areas,
  loading,
  canReview,
  onReview,
}: {
  exceptions: OperationsLedgerEvent[];
  areas: OperationsArea[];
  loading: boolean;
  canReview: boolean;
  onReview: (event: OperationsLedgerEvent) => void;
}) {
  return (
    <section className="border-border bg-card rounded-md border">
      <div className="border-border flex items-center justify-between border-b px-4 py-3">
        <div>
          <h2 className="text-base font-semibold">{opsCopy.reviewQueue}</h2>
          <p className="text-muted-foreground text-xs">{opsCopy.areaRuleProofQualityAndNext}</p>
        </div>
        <Badge variant="outline">{loading ? 'Loading' : `${exceptions.length} total`}</Badge>
      </div>
      {exceptions.length === 0 && !loading ? (
        <div className="p-4">
          <EmptyState
            title={opsCopy.noExceptionsYet}
            message="When AI observations match configured areas, contexts and rule templates, exceptions will appear here for review."
          />
        </div>
      ) : (
        <ExceptionTable
          exceptions={exceptions}
          areas={areas}
          onReview={onReview}
          canReview={canReview}
          compact
        />
      )}
    </section>
  );
}

function ExceptionTable({
  exceptions,
  areas,
  canReview,
  onReview,
  compact,
}: {
  exceptions: OperationsLedgerEvent[];
  areas: OperationsArea[];
  canReview: boolean;
  onReview: (event: OperationsLedgerEvent) => void;
  compact?: boolean;
}) {
  const { term, areaDisplayName, cameraDisplayName } = useLedgerLabels();
  if (exceptions.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          title={opsCopy.nothingToShow}
          message="No configured exception matches the selected filters."
        />
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="bg-muted/30 text-muted-foreground border-border border-b text-xs uppercase">
          <tr>
            <th className="px-4 py-3 text-left font-semibold">{opsCopy.time}</th>
            <th className="px-4 py-3 text-left font-semibold">{opsCopy.area}</th>
            <th className="px-4 py-3 text-left font-semibold">{opsCopy.exception}</th>
            <th className="px-4 py-3 text-left font-semibold">{opsCopy.proof}</th>
            {!compact ? (
              <th className="px-4 py-3 text-left font-semibold">{opsCopy.operationalValue}</th>
            ) : null}
            <th className="px-4 py-3 text-left font-semibold">{opsCopy.status}</th>
            <th className="px-4 py-3 text-right font-semibold">{opsCopy.action}</th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {exceptions.map((event) => {
            const area = areas.find((item) => item.id === event.areaId);
            return (
              <tr key={event.id} className="hover:bg-muted/25">
                <td className="px-4 py-4 align-top">
                  <div className="font-medium">{formatTime(event.occurredAt)}</div>
                  <div className="text-muted-foreground text-xs">
                    {formatDateTime(event.occurredAt)}
                  </div>
                </td>
                <td className="px-4 py-4 align-top">
                  <div className="font-medium">{event.sourceKind==='generic_alert'?term('generic_alert'):areaDisplayName(area, event.areaId)}</div>
                  <div className="text-muted-foreground text-xs">
                    {cameraDisplayName(event.cameraId, { area })}
                  </div>
                </td>
                <td className="max-w-md px-4 py-4 align-top">
                  <div className="font-medium">{event.title}</div>
                  <div className="text-muted-foreground mt-1 text-xs leading-5">
                    {event.plainLanguageIssue??event.title}
                  </div>
                </td>
                <td className="px-4 py-4 align-top">
                  <ProofBadge event={event} />
                </td>
                {!compact ? (
                  <td className="text-muted-foreground max-w-xs px-4 py-4 align-top text-xs leading-5">
                    {event.financialBasisStatus === 'not_configured'
                      ? 'Operational value only. Amounts appear after rates, bookings, POS or approved formulas are configured.'
                      : term(event.financialBasisStatus)}
                  </td>
                ) : null}
                <td className="px-4 py-4 align-top">
                  <Badge className={statusTone(event.status)} variant="outline">
                    {term(event.status)}
                  </Badge>
                </td>
                <td className="px-4 py-4 text-right align-top">
                  <Button size="sm" onClick={() => onReview(event)}>
                    {canReview ? 'Review' : 'View'}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DailyRightRail({
  contexts,
  rules,
  evidenceHealth,
  templates,
}: {
  contexts: OperationsContext[];
  rules: OperationsRule[];
  evidenceHealth: LedgerData['evidenceHealth'];
  templates: OperationsRuleTemplate[];
}) {
  const { term, cameraDisplayName } = useLedgerLabels();
  const readyRules = rules.filter((rule) => rule.deployabilityStatus === 'ready');
  const blockedRules = rules.filter((rule) =>
    [
      'needs_published_drawing',
      'needs_camera',
      'calibration_mismatch',
      'requires_dual_approval',
    ].includes(rule.deployabilityStatus),
  );
  const weakEvidence = evidenceHealth.filter(
    (item) => item.evidenceHealth?.status && item.evidenceHealth.status !== 'strong',
  );
  return (
    <aside className="grid gap-3">
      <RailCard title={opsCopy.operationalState} icon={CalendarClock}>
        {contexts.length === 0 ? (
          <p className="text-muted-foreground text-sm leading-6">
            {opsCopy.noContextsConfiguredTimeSensitiveRules}
          </p>
        ) : (
          <div className="grid gap-2">
            {contexts.slice(0, 4).map((context) => (
              <div key={context.id} className="border-border rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{context.label}</span>
                  <Badge className={statusTone(contextState(context))} variant="outline">
                    {contextState(context)}
                  </Badge>
                </div>
                <div className="text-muted-foreground mt-1 text-xs">
                  {formatDateTime(context.startsAt)} - {formatDateTime(context.endsAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </RailCard>
      <RailCard title={opsCopy.ruleHealth} icon={Gauge}>
        <div className="grid grid-cols-2 gap-2">
          <MiniStat label={opsCopy.templates} value={templates.length} />
          <MiniStat label={opsCopy.ready} value={readyRules.length} />
          <MiniStat label={opsCopy.configured} value={rules.length} />
          <MiniStat label={opsCopy.blocked} value={blockedRules.length} />
        </div>
      </RailCard>
      <RailCard title={opsCopy.evidenceHealth} icon={Camera}>
        {weakEvidence.length === 0 ? (
          <p className="text-muted-foreground text-sm leading-6">
            {opsCopy.noEvidenceIssuesReportedByThe}
          </p>
        ) : (
          <div className="grid gap-2">
            {weakEvidence.slice(0, 3).map((item) => (
              <div key={item.id} className="border-border rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{cameraDisplayName(item.cameraId)}</span>
                  <Badge className={statusTone(item.evidenceHealth.status)} variant="outline">
                    {term(item.evidenceHealth.status)}
                  </Badge>
                </div>
                <p className="text-muted-foreground mt-1 text-xs leading-5">
                  {item.evidenceHealth.message}
                </p>
              </div>
            ))}
          </div>
        )}
      </RailCard>
      <RailCard title={opsCopy.whyThisMatters} icon={ShieldCheck}>
        <p className="text-muted-foreground text-sm leading-6">
          {opsCopy.theLedgerDoesNotClaimLegal}
        </p>
      </RailCard>
    </aside>
  );
}

function RailCard({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border bg-card rounded-md border p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Icon className="h-4 w-4" />
        {title}
      </h3>
      {children}
    </section>
  );
}

function MiniStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="border-border rounded-md border p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}

function SetupWorkspace({
  areas,
  selectedArea,
  onSelectArea,
  mappings,
  contexts,
  templates,
  rules,
  evidenceHealth,
  capabilities,
  canWriteContext,
  canWriteCapability,
  canAdminOperations,
  accessLoading,
  onReload,
  onActionMessage,
}: {
  areas: OperationsArea[];
  selectedArea?: OperationsArea;
  onSelectArea: (areaId: string) => void;
  mappings: OperationsAreaCameraMapping[];
  contexts: OperationsContext[];
  templates: OperationsRuleTemplate[];
  rules: OperationsRule[];
  evidenceHealth: LedgerData['evidenceHealth'];
  capabilities: OperationsCameraCapability[];
  canWriteContext: boolean;
  canWriteCapability: boolean;
  canAdminOperations: boolean;
  accessLoading: boolean;
  onReload: () => Promise<void>;
  onActionMessage: (message: { tone: 'success' | 'error'; text: string } | null) => void;
}) {
  const locale = useLocale();
  const { term, areaDisplayName, cameraDisplayName } = useLedgerLabels();
  const areaMappings = selectedArea
    ? mappings.filter((mapping) => mapping.areaId === selectedArea.id)
    : [];
  const cameraIds = Array.from(
    new Set([
      ...(selectedArea?.cameraIds ?? []),
      ...areaMappings.map((mapping) => mapping.cameraId),
      ...capabilities.map((capability) => capability.cameraId),
    ]),
  );
  const now = React.useMemo(() => new Date(), []);
  const [contextLabel, setContextLabel] = React.useState('');
  const [contextType, setContextType] = React.useState('shift');
  const [contextStart, setContextStart] = React.useState(toDateTimeLocal(now));
  const [contextEnd, setContextEnd] = React.useState(
    toDateTimeLocal(new Date(now.getTime() + 8 * 60 * 60 * 1000)),
  );
  const [allowedOccupancy, setAllowedOccupancy] = React.useState('');
  const [ruleTemplateId, setRuleTemplateId] = React.useState(templates[0]?.id ?? '');
  const [ruleName, setRuleName] = React.useState('');
  const [capabilityCameraId, setCapabilityCameraId] = React.useState(cameraIds[0] ?? '');
  const selectedCapability = capabilities.find(
    (capability) => capability.cameraId === capabilityCameraId,
  );
  const capabilityCameraNameById = React.useMemo(() => {
    const entries = new Map<string, string>();
    capabilities.forEach((capability) => {
      if (capability.cameraName) {
        entries.set(capability.cameraId, capability.cameraName);
      }
    });
    return entries;
  }, [capabilities]);
  const displayCamera = React.useCallback(
    (cameraId: string, cameraName?: string | null) =>
      cameraDisplayName(cameraId, {
        area: selectedArea,
        cameraName: cameraName ?? capabilityCameraNameById.get(cameraId),
      }),
    [capabilityCameraNameById, selectedArea, locale],
  );
  const [capabilityDraft, setCapabilityDraft] = React.useState({
    detectionEnabled: true,
    trackingEnabled: true,
    faceDetectionEnabled: false,
    faceRecognitionEnabled: false,
    faceEligible: false,
  });
  const [savingSetup, setSavingSetup] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!ruleTemplateId && templates[0]?.id) setRuleTemplateId(templates[0].id);
  }, [ruleTemplateId, templates]);

  React.useEffect(() => {
    if (!capabilityCameraId && cameraIds[0]) setCapabilityCameraId(cameraIds[0]);
  }, [capabilityCameraId, cameraIds]);

  React.useEffect(() => {
    if (!selectedCapability) return;
    setCapabilityDraft({
      detectionEnabled: Boolean(selectedCapability.detectionEnabled),
      trackingEnabled: Boolean(selectedCapability.trackingEnabled),
      faceDetectionEnabled: Boolean(selectedCapability.faceDetectionEnabled),
      faceRecognitionEnabled: Boolean(selectedCapability.faceRecognitionEnabled),
      faceEligible: Boolean(selectedCapability.faceEligible),
    });
  }, [selectedCapability]);

  async function saveContext() {
    if (!selectedArea?.siteId || !contextLabel.trim()) return;
    setSavingSetup('context');
    onActionMessage(null);
    try {
      await createOperationsContext({
        siteId: selectedArea.siteId,
        areaIds: [selectedArea.id],
        type: contextType,
        label: contextLabel.trim(),
        startsAt: fromDateTimeLocal(contextStart),
        endsAt: fromDateTimeLocal(contextEnd),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        allowedOccupancy: allowedOccupancy ? Number(allowedOccupancy) : undefined,
        enabled: true,
      });
      setContextLabel('');
      setAllowedOccupancy('');
      await onReload();
      onActionMessage({ tone: 'success', text: opsCopy.contextSaved });
    } catch {
      onActionMessage({ tone: 'error', text: locale.startsWith('ar') ? 'تعذر حفظ السياق. راجع الاسم والجدول ثم أعد المحاولة.' : 'Context could not be saved. Review the label and schedule, then try again.' });
    } finally {
      setSavingSetup(null);
    }
  }

  async function saveRule() {
    const template = templates.find((item) => item.id === ruleTemplateId);
    if (!selectedArea?.siteId || !template) return;
    setSavingSetup('rule');
    onActionMessage(null);
    try {
      await createOperationsRuleInstance({
        siteId: selectedArea.siteId,
        areaId: selectedArea.id,
        ruleTemplateId: template.id,
        rulePackId: template.id,
        name: ruleName.trim() || template.label,
        enabled: false,
        deployabilityStatus: 'paused',
        financialBasisStatus: 'not_configured',
        parameters: {},
      });
      setRuleName('');
      await onReload();
      onActionMessage({ tone: 'success', text: opsCopy.ruleCreated });
    } catch {
      onActionMessage({ tone: 'error', text: locale.startsWith('ar') ? 'تعذر إنشاء القاعدة. راجع المنطقة والقالب ثم أعد المحاولة.' : 'The rule could not be created. Check the area and template, then try again.' });
    } finally {
      setSavingSetup(null);
    }
  }

  async function saveCapability() {
    if (!selectedArea?.siteId || !capabilityCameraId) return;
    setSavingSetup('capability');
    onActionMessage(null);
    try {
      await updateOperationsCameraCapability(capabilityCameraId, {
        siteId: selectedArea.siteId,
        ...capabilityDraft,
        faceEligibilityReason: capabilityDraft.faceEligible
          ? 'Approved from Operations Ledger setup.'
          : 'Not approved for identity use.',
      });
      await onReload();
      onActionMessage({ tone: 'success', text: opsCopy.capabilitySaved });
    } catch {
      onActionMessage({ tone: 'error', text: locale.startsWith('ar') ? 'تعذر حفظ إمكانات الكاميرا. راجع الكاميرا المحددة ثم أعد المحاولة.' : 'Camera capabilities could not be saved. Review the selected camera and try again.' });
    } finally {
      setSavingSetup(null);
    }
  }
  return (
    <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
      <section className="border-border bg-card rounded-md border">
        <div className="border-border border-b p-4">
          <h2 className="text-base font-semibold">{opsCopy.configuredAreas}</h2>
          <p className="text-muted-foreground text-sm">
            {opsCopy.customerFacingNamesMappedToCameras}
          </p>
        </div>
        <div className="grid gap-2 p-3">
          {areas.length === 0 ? (
            <EmptyState
              title={opsCopy.noAreasConfigured}
              message="Create operational areas and link them to published drawing geometry before enabling rules."
            />
          ) : (
            areas.map((area) => (
              <button
                key={area.id}
                type="button"
                onClick={() => onSelectArea(area.id)}
                className={cn(
                  'border-border hover:bg-muted/50 rounded-md border p-3 text-left',
                  selectedArea?.id === area.id &&
                    'border-primary/50 bg-primary/10 text-foreground shadow-sm',
                )}
              >
                <div className="font-medium">{areaDisplayName(area)}</div>
                <div className="text-muted-foreground mt-1 text-xs">{term(area.areaType)}</div>
              </button>
            ))
          )}
        </div>
      </section>

      <div className="grid gap-4">
        <section className="border-border bg-card rounded-md border p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h2 className="text-base font-semibold">{opsCopy.areaAndCameraMapping}</h2>
              <p className="text-muted-foreground mt-1 text-sm leading-6">
                {opsCopy.operationsLedgerConsumesGeometryFromThe}
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/admin/tools/drawing">
                <ExternalLink className="mr-2 h-4 w-4" />
                {opsCopy.openDrawingTool}
              </Link>
            </Button>
          </div>
          {!selectedArea ? (
            <div className="mt-4">
              <EmptyState
                title={opsCopy.selectAnArea}
                message="Choose a configured area to inspect linked cameras, published drawings and rule instances."
              />
            </div>
          ) : (
            <div className="mt-4 grid gap-3 lg:grid-cols-3">
              <SetupList title={opsCopy.linkedCameras} icon={Camera}>
                {(selectedArea.cameraIds ?? []).map((cameraId) => (
                  <Badge key={cameraId} variant="outline">
                    {displayCamera(cameraId)}
                  </Badge>
                ))}
              </SetupList>
              <SetupList title={opsCopy.publishedDrawings} icon={MapPinned}>
                <details className="text-xs">
                  <summary>{locale.startsWith('ar') ? 'تفاصيل استكشاف الأخطاء' : 'Troubleshooting details'}</summary>
                {(selectedArea.drawingRefs ?? [])
                  .flatMap((ref) => [...(ref.lineIds ?? []), ...(ref.polygonIds ?? [])])
                  .map((drawingId) => (
                    <Badge key={drawingId} variant="outline">
                      {drawingId}
                    </Badge>
                  ))}
                </details>
              </SetupList>
              <SetupList title={opsCopy.cameraRoles} icon={DoorOpen}>
                {areaMappings.map((mapping) => (
                  <Badge key={mapping.id} variant="outline">
                    {displayCamera(mapping.cameraId)} - {term(mapping.role)}
                  </Badge>
                ))}
              </SetupList>
            </div>
          )}
        </section>

        <section className="grid gap-4 xl:grid-cols-2">
          <AdminPanel
            title={opsCopy.operationalContextSetup}
            icon={CalendarClock}
            locked={!canWriteContext && !accessLoading}
            lockedText="Read-only. operations.context.write is required to create or update contexts."
          >
            {canWriteContext ? (
              <div className={cn('mb-4', setupEditorPanelClass)}>
                <h3 className="text-sm font-semibold">{opsCopy.addOperationalContext}</h3>
                <label className="grid gap-1 text-xs font-medium">
                  {opsCopy.contextLabel}
                  <input
                    className={formFieldClass}
                    value={contextLabel}
                    onChange={(event) => setContextLabel(event.target.value)}
                    placeholder={opsCopy.placeholderMorningShift}
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs font-medium">
                    {opsCopy.contextType}
                    <select
                      className={formFieldClass}
                      value={contextType}
                      onChange={(event) => setContextType(event.target.value)}
                    >
                      {contextTypeOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    {opsCopy.allowedOccupancy}
                    <input
                      className={formFieldClass}
                      type="number"
                      min="1"
                      value={allowedOccupancy}
                      onChange={(event) => setAllowedOccupancy(event.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    {opsCopy.dateFrom}
                    <input
                      className={formFieldClass}
                      type="datetime-local"
                      value={contextStart}
                      onChange={(event) => setContextStart(event.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    {opsCopy.dateTo}
                    <input
                      className={formFieldClass}
                      type="datetime-local"
                      value={contextEnd}
                      onChange={(event) => setContextEnd(event.target.value)}
                    />
                  </label>
                </div>
                <Button
                  size="sm"
                  onClick={() => void saveContext()}
                  disabled={!contextLabel.trim() || savingSetup === 'context'}
                >
                  {savingSetup === 'context' ? 'Saving' : opsCopy.createContext}
                </Button>
              </div>
            ) : null}
            {contexts.length === 0 ? (
              <EmptyState
                title={opsCopy.noContextsConfigured}
                message="Add shifts, bookings, allowed windows, events or overrides so rules know what is expected."
              />
            ) : (
              <div className="grid gap-2">
                {contexts.slice(0, 5).map((context) => (
                  <div key={context.id} className="border-border rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{context.label}</span>
                      <Badge className={statusTone(contextState(context))} variant="outline">
                        {contextState(context)}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground mt-1 text-xs">
                      {term(context.type)} · {formatDateTime(context.startsAt)} -{' '}
                      {formatDateTime(context.endsAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </AdminPanel>

          <AdminPanel
            title={opsCopy.ruleHealthAndDeployability}
            icon={Settings2}
            locked={!canAdminOperations && !accessLoading}
            lockedText="Read-only. rule write/publish permissions are required for changes."
          >
            <div className="grid gap-3">
              {canAdminOperations ? (
                <div className={setupEditorPanelClass}>
                  <h3 className="text-sm font-semibold">{opsCopy.addRuleInstance}</h3>
                  <label className="grid gap-1 text-xs font-medium">
                    {opsCopy.chooseTemplate}
                    <select
                      className={formFieldClass}
                      value={ruleTemplateId}
                      onChange={(event) => setRuleTemplateId(event.target.value)}
                    >
                      {templates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs font-medium">
                    {opsCopy.ruleName}
                    <input
                      className={formFieldClass}
                      value={ruleName}
                      onChange={(event) => setRuleName(event.target.value)}
                      placeholder={opsCopy.placeholderAreaAccessRule}
                    />
                  </label>
                  <Button
                    size="sm"
                    onClick={() => void saveRule()}
                    disabled={!selectedArea || !ruleTemplateId || savingSetup === 'rule'}
                  >
                    {savingSetup === 'rule' ? 'Saving' : opsCopy.createRule}
                  </Button>
                </div>
              ) : null}
              <div>
                <h3 className="mb-2 text-sm font-semibold">{opsCopy.genericRuleTemplates}</h3>
                <div className="flex flex-wrap gap-2">
                  {templates.map((template) => (
                    <Badge key={template.id} variant="outline">
                      {template.label}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="grid gap-2">
                {rules.length === 0 ? (
                  <EmptyState
                    title={opsCopy.noRuleInstances}
                    message="Create rule instances from templates and connect them to areas, cameras, drawings and context."
                  />
                ) : (
                  rules.slice(0, 6).map((rule) => (
                    <div key={rule.id} className="border-border rounded-md border p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          {rule.name?.trim() ? displayResourceName(rule.name, 'rule', locale) : term(rule.rulePackId)}
                        </span>
                        <Badge className={statusTone(rule.deployabilityStatus)} variant="outline">
                          {term(rule.deployabilityStatus)}
                        </Badge>
                      </div>
                      <div className="text-muted-foreground mt-1 text-xs">
                        {opsCopy.template}
                        {term(rule.rulePackId)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </AdminPanel>
        </section>

        <section className="grid gap-4 xl:grid-cols-2">
          <AdminPanel title={opsCopy.evidenceHealth} icon={Gauge}>
            {evidenceHealth.length === 0 ? (
              <EmptyState
                title={opsCopy.noEvidenceAuditYet}
                message="Evidence health will appear after cameras are audited for clip, snapshot, stream, lighting and calibration quality."
              />
            ) : (
              <div className="grid gap-2">
                {evidenceHealth.map((item) => (
                  <div key={item.id} className="border-border rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{displayCamera(item.cameraId)}</span>
                      <Badge className={statusTone(item.evidenceHealth.status)} variant="outline">
                        {term(item.evidenceHealth.status)}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs leading-5">
                      {item.evidenceHealth.message}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </AdminPanel>

          <AdminPanel
            title={opsCopy.cameraCapabilityAndIdentitySetup}
            icon={Fingerprint}
            locked={!canWriteCapability && !accessLoading}
            lockedText="Read-only. operations.camera_capability.write is required to publish capability changes."
          >
            {canWriteCapability ? (
              <div className={cn('mb-4', setupEditorPanelClass)}>
                <h3 className="text-sm font-semibold">{opsCopy.capabilityEditor}</h3>
                <label className="grid gap-1 text-xs font-medium">
                  {opsCopy.selectCamera}
                  <select
                    className={formFieldClass}
                    value={capabilityCameraId}
                    onChange={(event) => setCapabilityCameraId(event.target.value)}
                  >
                    {cameraIds.map((cameraId) => (
                      <option key={cameraId} value={cameraId}>
                        {displayCamera(cameraId)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ['detectionEnabled', opsCopy.detection],
                      ['trackingEnabled', opsCopy.tracking],
                      ['faceDetectionEnabled', opsCopy.faceDetection],
                      ['faceRecognitionEnabled', opsCopy.faceRecognition],
                      ['faceEligible', opsCopy.faceEligible],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="border-border bg-background/70 flex items-center justify-between rounded-md border px-3 py-2 text-sm"
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={capabilityDraft[key]}
                        onChange={(event) =>
                          setCapabilityDraft((current) => ({
                            ...current,
                            [key]: event.target.checked,
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
                <Button
                  size="sm"
                  onClick={() => void saveCapability()}
                  disabled={!capabilityCameraId || savingSetup === 'capability'}
                >
                  {savingSetup === 'capability' ? 'Saving' : opsCopy.saveCapability}
                </Button>
              </div>
            ) : null}
            {capabilities.length === 0 ? (
              <EmptyState
                title={opsCopy.noCameraCapabilityAudit}
                message="Run suitability audits before enabling identity on selected cameras. Elevated cameras can remain detection/tracking only."
              />
            ) : (
              <div className="grid gap-2">
                {capabilities.map((capability) => (
                  <div
                    key={capability.id ?? capability.cameraId}
                    className="border-border rounded-md border p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium">
                          {displayCamera(capability.cameraId, capability.cameraName)}
                        </div>
                        <div className="text-muted-foreground mt-1 text-xs">
                          {areaDisplayName(selectedArea)}
                        </div>
                      </div>
                      <Badge
                        className={
                          capability.faceEligible ? statusTone('ready') : statusTone('warning')
                        }
                        variant="outline"
                      >
                        {capability.faceEligible ? 'Identity eligible' : 'Detection/tracking only'}
                      </Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <CapabilityFlag
                        label={opsCopy.detection}
                        enabled={capability.detectionEnabled}
                      />
                      <CapabilityFlag
                        label={opsCopy.tracking}
                        enabled={capability.trackingEnabled}
                      />
                      <CapabilityFlag
                        label={opsCopy.faceDetection}
                        enabled={capability.faceDetectionEnabled}
                      />
                      <CapabilityFlag
                        label={opsCopy.faceRecognition}
                        enabled={capability.faceRecognitionEnabled}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </AdminPanel>
        </section>
      </div>
    </div>
  );
}

function SetupList({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <div className="border-border rounded-md border p-3">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Icon className="h-4 w-4" />
        {title}
      </div>
      <div className="flex min-h-8 flex-wrap gap-2">{children}</div>
    </div>
  );
}

function AdminPanel({
  title,
  icon: Icon,
  children,
  locked,
  lockedText,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  locked?: boolean;
  lockedText?: string;
}) {
  return (
    <section className="border-border bg-card rounded-md border p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon className="h-4 w-4" />
          {title}
        </h2>
        {locked ? (
          <Badge
            variant="outline"
            className="border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200"
          >
            {opsCopy.readOnly}
          </Badge>
        ) : null}
      </div>
      {locked && lockedText ? (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/25 dark:text-amber-100">
          {lockedText}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function CapabilityFlag({ label, enabled }: { label: string; enabled?: boolean }) {
  return (
    <div className="border-border flex items-center justify-between rounded-md border px-2 py-2">
      <span>{label}</span>
      <Badge className={enabled ? statusTone('ready') : statusTone('warning')} variant="outline">
        {enabled ? 'ON' : 'OFF'}
      </Badge>
    </div>
  );
}

function ReportsPanel({
  canRunReport,
  siteId,
  report,
  loading,
  areas,
  selectedAreaId,
  onGenerate,
}: {
  canRunReport: boolean;
  siteId?: string;
  report: OperationsReport | null;
  loading: boolean;
  areas: OperationsArea[];
  selectedAreaId?: string;
  onGenerate: (options: ReportOptions) => void;
}) {
  const { areaDisplayName } = useLedgerLabels();
  const now = React.useMemo(() => new Date(), []);
  const [reportAreaId, setReportAreaId] = React.useState(selectedAreaId ?? 'all');
  const [from, setFrom] = React.useState(
    toDateTimeLocal(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)),
  );
  const [to, setTo] = React.useState(toDateTimeLocal(now));
  const [sections, setSections] = React.useState<ReportSectionId[]>(
    reportSectionOptions.map((section) => section.id),
  );
  const sectionLabels: Record<ReportSectionId, string> = {
    exceptions: opsCopy.openExceptions,
    resolved: opsCopy.resolvedExceptions,
    evidence_health: opsCopy.evidenceIssues,
    rule_performance: opsCopy.rulePerformance,
    billing_pending: opsCopy.billingPending,
  };
  function toggleSection(sectionId: ReportSectionId) {
    setSections((current) =>
      current.includes(sectionId)
        ? current.filter((item) => item !== sectionId)
        : [...current, sectionId],
    );
  }
  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="border-border bg-card rounded-md border p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 className="text-base font-semibold">{opsCopy.operationsReport}</h2>
            <p className="text-muted-foreground mt-1 text-sm leading-6">
              {opsCopy.generateAModuleScopedReportWith}
            </p>
          </div>
          <Button
            onClick={() => onGenerate({ areaId: reportAreaId, from, to, sections })}
            disabled={!canRunReport || !siteId || loading || sections.length === 0}
          >
            <FileText className="mr-2 h-4 w-4" />
            {loading ? opsCopy.generatingPreview : opsCopy.generatePreview}
          </Button>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          <label className="grid gap-1 text-xs font-medium">
            {opsCopy.reportArea}
            <select
              className={formFieldClass}
              value={reportAreaId}
              onChange={(event) => setReportAreaId(event.target.value)}
            >
              <option value="all">{opsCopy.allAreas}</option>
              {areas.map((area) => (
                <option key={area.id} value={area.id}>
                  {areaDisplayName(area)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">
            {opsCopy.dateFrom}
            <input
              className={formFieldClass}
              type="datetime-local"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium">
            {opsCopy.dateTo}
            <input
              className={formFieldClass}
              type="datetime-local"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {reportSectionOptions.map((section) => (
            <label
              key={section.id}
              className="border-border flex items-center justify-between rounded-md border px-3 py-2 text-sm"
            >
              <span>{sectionLabels[section.id]}</span>
              <input
                type="checkbox"
                checked={sections.includes(section.id)}
                onChange={() => toggleSection(section.id)}
              />
            </label>
          ))}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <Metric
            label={opsCopy.total}
            value={report?.preview?.totalExceptions ?? 0}
            icon={ClipboardList}
            tone="blue"
          />
          <Metric
            label={opsCopy.open}
            value={report?.preview?.openExceptions ?? 0}
            icon={AlertTriangle}
            tone="amber"
          />
          <Metric
            label={opsCopy.resolved}
            value={report?.preview?.resolvedExceptions ?? 0}
            icon={CheckCircle2}
            tone="emerald"
          />
          <Metric
            label={opsCopy.weakEvidence}
            value={report?.preview?.weakEvidence ?? 0}
            icon={Camera}
            tone="rose"
          />
        </div>
      </div>
      <div className="border-border bg-card rounded-md border p-4">
        <h3 className="text-sm font-semibold">{opsCopy.reportScope}</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {sections.length === reportSectionOptions.length ? (
            <Badge variant="outline">{opsCopy.allReportSections}</Badge>
          ) : (
            sections.map((sectionId) => (
              <Badge key={sectionId} variant="outline">
                {sectionLabels[sectionId]}
              </Badge>
            ))
          )}
          <Badge variant="outline">
            {reportAreaId === 'all'
              ? opsCopy.allAreas
              : areaDisplayName(
                  areas.find((area) => area.id === reportAreaId),
                  opsCopy.selectedAreaOnly,
                )}
          </Badge>
        </div>
        <p className="text-muted-foreground mt-4 text-sm leading-6">
          {opsCopy.exportsUseTheOperationsLedgerModule}
        </p>
      </div>
    </section>
  );
}

function RoleQueuePanel({ enabled, actor }: { enabled: boolean; actor?: string }) {
  const [items, setItems] = React.useState<OperationsRoleQueueItem[]>([]);
  const [hasMore, setHasMore] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const refresh = React.useCallback(async () => {
    const page = await readOperationsRoleQueue(); setItems(page.items); setHasMore(page.hasMore);
    setMessage(page.available ? '' : 'Role escalations are unavailable until task policy is configured.');
  }, []);
  React.useEffect(() => { if (enabled && actor) void refresh().catch(() => setMessage('Role queue is unavailable.')); }, [enabled, actor, refresh]);
  if (!enabled || !actor) return null;
  async function acknowledge(item: OperationsRoleQueueItem) {
    setBusy(true); setMessage(''); let key: string | undefined;
    try {
      const pending = prepareRoleQueueAck(item, actor!); key = pending.key;
      await acknowledgeOperationsRoleQueue(item, pending.body); sessionStorage.removeItem(key); await refresh();
      setMessage('Escalation acknowledged.');
    } catch (error) {
      if (error instanceof OperationsLedgerRequestError && error.status === 409 && key) {
        sessionStorage.removeItem(key); await refresh().catch(() => undefined);
        setMessage('The task changed. Review the current escalation.');
      } else setMessage('Acknowledgement could not be confirmed. Retry to use the same request.');
    } finally { setBusy(false); }
  }
  return <section className="border-border bg-card rounded-md border p-4" aria-label="Role escalations">
    <h2 className="font-semibold">Role escalations</h2>
    {message && <p role="status">{message}</p>}
    {items.length === 0 && !message && <p>No pending escalations in your current scope.</p>}
    <ul>{items.map(item => <li key={item.id} className="mt-2 flex items-center justify-between gap-3">
      <span>{item.event.title} · {formatDateTime(item.createdAt)}</span>
      <Button variant="outline" disabled={busy} onClick={() => void acknowledge(item)}>Acknowledge</Button>
    </li>)}</ul>
    {hasMore && <p>More escalations are pending; refresh after handling these items.</p>}
    <Button variant="outline" disabled={busy} onClick={() => void refresh().catch(() => setMessage('Role queue is unavailable.'))}>Refresh</Button>
  </section>;
}

function TaskPolicyPanel({ tenant, actor, enabled }: { tenant?: string; actor?: string; enabled: boolean }) {
  const scope = useAuthenticatedScope();
  if (!enabled || !tenant || !actor || !scope) return null;
  const storageKey = `operations-ledger-policy:${JSON.stringify([tenant, actor])}`;
  return <TaskPolicySelection key={JSON.stringify([scope, tenant, actor])} scope={scope} storageKey={storageKey} />;
}

function TaskPolicySelection({ scope, storageKey }: { scope: string; storageKey: string }) {
  const [workflowId, setWorkflowId] = React.useState('');
  const [workflows, setWorkflows] = React.useState<WorkflowPage['items']>([]);
  const [cursor, setCursor] = React.useState<string>();
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [listError, setListError] = React.useState(false);
  React.useEffect(() => {
    const controller = new AbortController();
    void listWorkflows(scope, cursor, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setWorkflows(previous => cursor ? [...previous, ...page.items.filter(item =>
        !previous.some(prior => prior.workflowId === item.workflowId))] : page.items);
      setNextCursor(page.nextCursor);
    }).catch(() => { if (!controller.signal.aborted) setListError(true); });
    return () => controller.abort();
  }, [scope, cursor]);

  return <div className="space-y-3">
    <label>Workflow<select className="ml-2 rounded border bg-background" value={workflowId}
      onChange={event => setWorkflowId(event.target.value)}>
      <option value="">Tenant default</option>
      {workflows.map(item => <option key={item.workflowId} value={item.workflowId}>{item.name}</option>)}
    </select></label>
    {nextCursor && <Button type="button" variant="outline" disabled={nextCursor === cursor}
      onClick={() => setCursor(nextCursor)}>More workflows</Button>}
    {listError && <p role="status">Named workflows could not be loaded.</p>}
    <TaskPolicyFields key={workflowId} scope={scope} workflowId={workflowId || undefined}
      storageKey={workflowId ? `${storageKey}:${JSON.stringify(workflowId)}` : storageKey} />
  </div>;
}

function TaskPolicyFields({ scope, workflowId, storageKey: key }: { scope: string; workflowId?: string; storageKey: string }) {
  const actions: OperationsTaskAction[] = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
  const evidence = ['snapshotObjectId', 'clipObjectId', 'recordingId'];
  const [policy, setPolicy] = React.useState<OperationsTaskPolicy | null>(null);
  const [workflow, setWorkflow] = React.useState<OperationsTaskWorkflow>();
  const [loaded, setLoaded] = React.useState(false);
  const [roles, setRoles] = React.useState<Array<{ id: string; name: string; status: string }>>([]);
  const [dueMinutes, setDueMinutes] = React.useState('');
  const [acceptanceSeconds, setAcceptanceSeconds] = React.useState('');
  const [reminderSeconds, setReminderSeconds] = React.useState('');
  const [role, setRole] = React.useState('');
  const [transitionRoles, setTransitionRoles] = React.useState<Partial<Record<OperationsTaskAction, string[]>>>({});
  const [evidenceKinds, setEvidenceKinds] = React.useState<Partial<Record<OperationsTaskAction, string[]>>>({});
  const [pending, setPending] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const refresh = React.useCallback(async (signal?: AbortSignal) => {
    const [value, available] = await Promise.all([
      readOperationsTaskPolicy(scope, workflowId, signal), readOperationsTenantRoles(scope, signal),
    ]);
    if (signal?.aborted) return;
    const named = workflowId ? value.workflow : undefined;
    if (workflowId && (!named || named.id !== workflowId || !named.name || !Array.isArray(named.cameraIds) ||
        !named.cameraIds.length || !value.policy?.revision)) throw new Error('Named task policy is unavailable.');
    setWorkflow(named);
    setPolicy(value.policy); setRoles(available.data.filter(item => item.status === 'active'));
    setDueMinutes(value.policy ? String(value.policy.attendanceDueMs / 60000) : '');
    setAcceptanceSeconds(value.policy?.acceptanceDueMs === undefined ? '' : String(value.policy.acceptanceDueMs / 1000));
    setReminderSeconds(value.policy?.reminderMs === undefined ? '' : String(value.policy.reminderMs / 1000));
    setRole(value.policy?.escalationRoleId ?? ''); setTransitionRoles(value.policy?.transitionRoles ?? {});
    setEvidenceKinds(value.policy?.evidenceKinds ?? {}); setLoaded(true);
  }, [scope, workflowId]);
  React.useEffect(() => {
    try { setPending(sessionStorage.getItem(key)); } catch { setMessage('Policy storage is unavailable.'); return; }
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {
      if (!controller.signal.aborted) setMessage('Task policy or tenant roles are unavailable.');
    });
    return () => controller.abort();
  }, [key, refresh]);
  async function save(retry = false) {
    if (!key || saving) return;
    setSaving(true); setMessage('');
    try {
      let raw = sessionStorage.getItem(key);
      if (!retry) {
        if (raw) throw new Error('Retry the pending policy change first.');
        const minutes = Number(dueMinutes);
        const optionalMilliseconds = (value: string) => { if (!value.trim()) return undefined; const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(value); return match ? Number(match[1]) * 1000 + Number(((match[2] ?? '') + '000').slice(0, 3)) : NaN; };
        const acceptanceDueMs = optionalMilliseconds(acceptanceSeconds), reminderMs = optionalMilliseconds(reminderSeconds);
        if (!Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 525600 || !role || actions.some(action => !(transitionRoles[action]?.length)) ||
          !(evidenceKinds.resolve?.length) || !(evidenceKinds.verify?.length) || [acceptanceDueMs, reminderMs].some(value => value !== undefined && (!Number.isSafeInteger(value) || value <= 0 || value > 86400000)) || reminderMs !== undefined && acceptanceDueMs === undefined)
          throw new Error('Review the due times, escalation role, action roles and evidence. Acceptance reminders require an acceptance due time.');
        const next = { attendanceDueMs: minutes * 60000, ...(acceptanceDueMs === undefined ? {} : { acceptanceDueMs }), ...(reminderMs === undefined ? {} : { reminderMs }), escalationRoleId: role,
          transitionRoles: Object.fromEntries(actions.map(action => [action, transitionRoles[action] ?? []])),
          evidenceKinds: Object.fromEntries(actions.map(action => [action, evidenceKinds[action] ?? []])) } as Omit<OperationsTaskPolicy, 'revision'>;
        raw = prepareOperationsTaskPolicy(key, policy?.revision ?? null, next, workflow); setPending(raw);
      }
      if (!raw) throw new Error('No pending policy change.');
      const body = JSON.parse(raw);
      if (body.workflowId !== workflowId) throw new Error('The pending policy change belongs to a different workflow.');
      await saveOperationsTaskPolicy(body, scope);
      sessionStorage.removeItem(key); setPending(null); await refresh(); setMessage('Task policy saved.');
    } catch (error) {
      if (error instanceof OperationsLedgerRequestError && error.status === 409) {
        sessionStorage.removeItem(key); setPending(null); await refresh().catch(() => undefined);
        setMessage('The policy changed or has unfinished tasks. Review the current policy before trying again.');
      } else setMessage(error instanceof Error && !error.message.startsWith('Operations Ledger request failed:') ? error.message : 'Task policy could not be saved. Retry the pending change.');
    } finally { setSaving(false); }
  }
  return <section className="border-border bg-card rounded-md border p-4" aria-label="Task policy">
    <h2 className="font-semibold">{workflow ? `Task policy · ${workflow.name}` : 'Task policy'}</h2>
    {message && <p role="status">{message}</p>}
    {!loaded ? <p>Task policy is unavailable until tenant roles can be read.</p> : <div className="mt-3 grid gap-3">
      <label>Attendance due (minutes)<input className="ml-2 rounded border bg-transparent px-2" type="number" min="1" max="525600" value={dueMinutes} onChange={event => setDueMinutes(event.target.value)} /></label>
      <label>Acceptance due (seconds, optional)<input className="ml-2 rounded border bg-transparent px-2" type="number" min="0.001" max="86400" step="0.001" value={acceptanceSeconds} onChange={event => setAcceptanceSeconds(event.target.value)} /></label>
      <label>Acceptance reminder interval (seconds, optional)<input className="ml-2 rounded border bg-transparent px-2" type="number" min="0.001" max="86400" step="0.001" value={reminderSeconds} onChange={event => setReminderSeconds(event.target.value)} /></label>
      <label>Escalation role<select className="ml-2 rounded border bg-background px-2" value={role} onChange={event => setRole(event.target.value)}><option value="">Choose a role</option>{roles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {actions.map(action => <fieldset key={action} className="rounded border p-2"><legend>{action}</legend>
        <label>Allowed roles<select multiple className="ml-2 rounded border bg-background" value={transitionRoles[action] ?? []} onChange={event => setTransitionRoles({ ...transitionRoles, [action]: Array.from(event.target.selectedOptions, option => option.value) })}>{roles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div>Permitted evidence {evidence.map(kind => <label key={kind} className="ml-2"><input type="checkbox" checked={(evidenceKinds[action] ?? []).includes(kind)} onChange={event => setEvidenceKinds({ ...evidenceKinds, [action]: event.target.checked ? [...(evidenceKinds[action] ?? []), kind] : (evidenceKinds[action] ?? []).filter(value => value !== kind) })} /> {kind === 'snapshotObjectId' ? 'Snapshot' : kind === 'clipObjectId' ? 'Clip' : 'Recording'}</label>)}</div>
      </fieldset>)}
      <div className="flex gap-2"><Button disabled={saving || Boolean(pending)} onClick={() => void save()}>Save policy</Button>{pending && <Button variant="outline" disabled={saving} onClick={() => void save(true)}>Retry pending policy change</Button>}</div>
    </div>}
  </section>;
}

function SecurityPanel({ canAdminOperations }: { canAdminOperations: boolean }) {
  const rows = [
    [
      'operations.ledger.read',
      'View ledger, exceptions and setup read views',
      'Owner, Supervisor, Admin, Viewer',
    ],
    [
      'operations.events.review',
      'Make decisions on assigned exceptions',
      'Owner, Supervisor, Ops Admin',
    ],
    ['operations.context.write', 'Create or update operational context', 'Owner, Ops Admin'],
    ['operations.rules.write', 'Create rule instances from templates', 'Ops Admin'],
    ['operations.rules.publish', 'Publish deployable rule instances', 'Ops Admin'],
    [
      'operations.camera_capability.write',
      'Update camera capability and identity readiness',
      'Security Admin',
    ],
    ['operations.identity.write', 'Approve selected-camera identity usage', 'Security Admin'],
    [
      'operations.reports.run',
      'Generate Operations Ledger reports',
      'Owner, Supervisor, Ops Admin',
    ],
  ];
  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="border-border bg-card rounded-md border p-4">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">{opsCopy.securityIamAndAuditScope}</h2>
            <p className="text-muted-foreground mt-1 text-sm leading-6">
              {opsCopy.everyOperationIsTenantScopedObject}
            </p>
          </div>
          <Badge
            className={canAdminOperations ? statusTone('ready') : statusTone('warning')}
            variant="outline"
          >
            {canAdminOperations ? 'Admin access' : 'Read-only'}
          </Badge>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-muted/30 text-muted-foreground border-border border-b text-xs uppercase">
              <tr>
                <th className="px-3 py-3 text-left">{opsCopy.permission}</th>
                <th className="px-3 py-3 text-left">{opsCopy.purpose}</th>
                <th className="px-3 py-3 text-left">{opsCopy.typicalRoles}</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map(([permission, purpose, roles]) => (
                <tr key={permission}>
                  <td className="px-3 py-3 font-medium">{permission}</td>
                  <td className="text-muted-foreground px-3 py-3">{purpose}</td>
                  <td className="px-3 py-3">{roles}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="grid gap-3">
        <RailCard title={opsCopy.identityGovernance} icon={Fingerprint}>
          <div className="grid gap-2 text-sm">
            <GovernanceStep icon={BadgeCheck} title={opsCopy.eligibleCamerasOnly} />
            <GovernanceStep icon={UserCheck} title={opsCopy.purposeAndApprovalRequired} />
            <GovernanceStep icon={LockKeyhole} title={opsCopy.enabledWithExpiryAndAudit} />
            <GovernanceStep icon={ShieldCheck} title={opsCopy.noRawEmbeddingsInFrontend} />
          </div>
        </RailCard>
        <RailCard title={opsCopy.asvsL2Scope} icon={ShieldCheck}>
          <p className="text-muted-foreground text-sm leading-6">
            {opsCopy.tenantIsolationObjectLevelAuthorizationCsrf}
          </p>
        </RailCard>
      </div>
    </section>
  );
}

function GovernanceStep({
  icon: Icon,
  title,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
}) {
  return (
    <div className="border-border flex items-center gap-3 rounded-md border p-3">
      <Icon className="text-primary h-4 w-4" />
      <span className="font-medium">{title}</span>
    </div>
  );
}

function ExceptionDetailSheet({
  open,
  manualReview,
  onOpenChange,
  event,
  area,
  rule,
  onDecision,
  decisionLoading,
  canReview,
  canDecide,
  taskCapabilities,
  taskScope,
  taskLoading,
  pendingTask,
  onTask,
}: {
  open: boolean;
  manualReview: boolean;
  onOpenChange: (open: boolean) => void;
  event: OperationsLedgerEvent | null;
  area?: OperationsArea;
  rule?: OperationsRule;
  onDecision: (decision: string) => Promise<void>;
  decisionLoading: string | null;
  canReview: boolean;
  canDecide: boolean;
  taskCapabilities: OperationsTaskCapabilities | null;
  taskScope?: string;
  taskLoading: boolean;
  pendingTask: ReturnType<typeof readPendingOperationsTask>;
  onTask: (action: OperationsTaskAction, assigneeId: string, evidenceRefs: Record<string, string>, retry?: boolean) => Promise<void>;
}) {
  const [readbackLabels, setReadbackLabels] = React.useState<{ key: string; labels: NonNullable<OperationsLedgerEvent['taskLabels']> } | null>(null);
  const readbackKey = JSON.stringify([event?.id, event?.tenantId, event?.registryId ?? event?.cameraId, event?.version, event?.task?.assigneeId, event?.task?.backupId]);
  React.useEffect(() => {
    const controller = new AbortController(); setReadbackLabels(null);
    if (open && !taskScope && event && Number.isSafeInteger(event.version)) {
      void readOperationsException(event.id, controller.signal).then(current => {
        if (!controller.signal.aborted && current.id === event.id && current.tenantId === event.tenantId && (current.registryId ?? current.cameraId) === (event.registryId ?? event.cameraId) && current.version === event.version && current.task?.assigneeId === event.task?.assigneeId && current.task?.backupId === event.task?.backupId && current.taskLabels) setReadbackLabels({ key: readbackKey, labels: current.taskLabels });
      }).catch(() => {});
    }
    return () => controller.abort();
  }, [open, taskScope, readbackKey]);
  const taskLabels = taskScope ? event?.taskLabels : readbackLabels?.key === readbackKey ? readbackLabels.labels : undefined;
  const [assigneeId, setAssigneeId] = React.useState('');
  const [assigneeSearch, setAssigneeSearch] = React.useState(''), [assigneeQuery, setAssigneeQuery] = React.useState('');
  const [assigneeResult, setAssigneeResult] = React.useState<{ key: string; data: Awaited<ReturnType<typeof readOperationsTaskAssignees>> } | null>(null), [assigneeError, setAssigneeError] = React.useState(false);
  const assigneeKey = JSON.stringify([taskScope, event?.id, event?.version, assigneeQuery, open, canReview, taskCapabilities]);
  const assignees = assigneeResult?.key === assigneeKey ? assigneeResult.data : null;
  React.useEffect(() => {
    const controller = new AbortController(); setAssigneeResult(null); setAssigneeId(''); setAssigneeError(false);
    if (open && canReview && event && taskCapabilities?.available && taskCapabilities.actions.some(item => item.action === 'assign')) {
      void readOperationsTaskAssignees(event.id, assigneeQuery, controller.signal, taskScope).then(value => { if (!controller.signal.aborted) setAssigneeResult({ key: assigneeKey, data: value }); }).catch(() => { if (!controller.signal.aborted) setAssigneeError(true); });
    }
    return () => controller.abort();
  }, [open, canReview, event?.id, event?.version, taskScope, taskCapabilities, assigneeQuery, assigneeKey]);
  const locale = useLocale();
  const { term, areaDisplayName, cameraDisplayName } = useLedgerLabels();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{event?.title ?? 'Exception detail'}</SheetTitle>
          <SheetDescription>
            {event?.sourceKind==='generic_alert'?term('generic_alert'):areaDisplayName(area, event?.areaId ?? 'Selected area')} -{' '}
            {cameraDisplayName(event?.cameraId, { area })} - {formatDateTime(event?.occurredAt)}
          </SheetDescription>
        </SheetHeader>
        {!event ? (
          <EmptyState
            title={opsCopy.noExceptionSelected}
            message="Select an exception to review."
          />
        ) : (
          <div className="mt-4 grid gap-4">
            {manualReview && <p>{locale.startsWith('ar') ? 'مراجعة يدوية للموظفين. حالة الأتمتة غير متاحة في هذا العرض.' : 'Manual staff review. Automation status is unavailable in this view.'}</p>}
            <DetailSection title={opsCopy.whatHappened} icon={ClipboardList}>
              <p>{event.plainLanguageIssue??event.title}</p>
              {event.sourceKind==='generic_alert'&&<p className="text-muted-foreground mt-2">{term(`producer_reported_${event.sourceTimeAssurance}`)}{' '}
                {locale.startsWith('ar')?'استُلم في: ':'Received: '}{formatDateTime(event.sourceReceivedAt)}</p>}
            </DetailSection>
            <DetailSection title={opsCopy.evidence} icon={Camera}>
              <div className="rounded-md border border-slate-700 bg-slate-950 p-4 text-white">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span>{cameraDisplayName(event.cameraId, { area })}</span>
                  <span>{formatTime(event.occurredAt)}</span>
                </div>
                <div className="mt-4 grid h-44 place-items-center rounded-md border border-dashed border-slate-500 bg-slate-900 text-sm text-slate-300">
                  {opsCopy.evidencePreviewAppearsWhenClipOr}
                </div>
              </div>
              <div className="mt-3">
                <ProofBadge event={event} />
              </div>
            </DetailSection>
            <div className="grid gap-4 lg:grid-cols-2">
              <DetailSection title={opsCopy.operationalContext} icon={CalendarClock}>
                {event.sourceKind==='generic_alert'?<Fact label={locale.startsWith('ar')?'المصدر':'Source'} value={term('generic_alert')} />:<>
                  <Fact label={opsCopy.area} value={areaDisplayName(area, event.areaId)} />
                  <Fact label={opsCopy.ruleTemplate}
                    value={rule?.name?.trim() ? displayResourceName(rule.name, 'rule', locale) : term(rule?.rulePackId ?? event.rulePackId)} />
                </>}
                <Fact label={opsCopy.financialBasis} value={term(event.financialBasisStatus)} />
              </DetailSection>
              <DetailSection title={opsCopy.whatThisProves} icon={ShieldCheck}>
                <p>{event.limitation??term(undefined)}</p>
                <p className="text-muted-foreground mt-2">{opsCopy.theSystemDoesNotClaimLegal}</p>
              </DetailSection>
            </div>
            <DetailSection title="Task" icon={UserCheck}>
              <Fact label="State" value={event.task?.state ?? 'Unassigned'} />
              {event.task?.assigneeId && <Fact label="Assignee" value={taskLabels?.find(item => item.id === event.task?.assigneeId)?.label ?? 'Staff name unavailable'} />}
              {event.task?.backupId && <Fact label="Backup" value={taskLabels?.find(item => item.id === event.task?.backupId)?.label ?? 'Staff name unavailable'} />}
              {event.task?.acceptanceDueAt && <Fact label="Acceptance due" value={formatDateTime(event.task.acceptanceDueAt)} />}
              {event.task?.acceptanceOverdueAt && <Fact label="Acceptance overdue since" value={formatDateTime(event.task.acceptanceOverdueAt)} />}
              {typeof event.task?.acceptanceReminderMs === 'number' && Number.isSafeInteger(event.task.acceptanceReminderMs) && event.task.acceptanceReminderMs > 0 && <Fact label="Acceptance reminder interval" value={`${event.task.acceptanceReminderMs / 1000} seconds`} />}
              {event.task?.dueAt && <Fact label="Attendance due" value={formatDateTime(event.task.dueAt)} />}
              {event.task?.overdueAt && <Fact label="Attendance overdue since" value={formatDateTime(event.task.overdueAt)} />}
              {canReview && pendingTask && <Button variant="outline" disabled={taskLoading} onClick={() => void onTask(pendingTask.action, '', {}, true)}>Retry pending {pendingTask.action}</Button>}
              {canReview && !taskCapabilities && <p>Checking available task actions…</p>}
              {canReview && taskCapabilities && !taskCapabilities.available && <p>Task actions are unavailable.</p>}
              {canReview && taskCapabilities?.available && <div className="mt-2 grid gap-2">
                {taskCapabilities.actions.some(item => item.action === 'assign') && <>
                  <label>Find staff <input maxLength={100} value={assigneeSearch} onChange={event => setAssigneeSearch(event.target.value)} /></label>
                  <Button variant="outline" onClick={() => setAssigneeQuery(assigneeSearch.trim())}>Search staff</Button>
                  <label>Assignee <select value={assigneeId} disabled={!assignees} onChange={event => setAssigneeId(event.target.value)}><option value="">Choose staff</option>{assignees?.items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                  {assignees?.limited && <p>Staff results are limited. Search by name.</p>}
                  {assigneeError && <p>Eligible staff choices are unavailable.</p>}
                </>}
                <div className="flex flex-wrap gap-2">{taskCapabilities.actions.map(item => <Button key={item.action} variant="outline"
                  disabled={taskLoading || (item.action === 'assign' && !assignees?.items.some(person => person.id === assigneeId)) ||
                    (['resolve', 'verify'].includes(item.action) && !Object.keys(item.evidenceRefs).length)}
                  onClick={() => void onTask(item.action, assigneeId, item.evidenceRefs)}>{item.action}</Button>)}</div>
                {taskCapabilities.actions.some(item => ['resolve', 'verify'].includes(item.action) && !Object.keys(item.evidenceRefs).length) &&
                  <p>Eligible existing evidence is required to resolve or verify.</p>}
              </div>}
            </DetailSection>
            <DetailSection title={opsCopy.decision} icon={ClipboardCheck}>
              {canDecide ? (
                <div className="flex flex-wrap gap-2">
                  {decisionActions.map((action) => (
                    <Button
                      key={action.id}
                      variant={action.id === 'resolved' ? 'default' : 'outline'}
                      disabled={Boolean(decisionLoading)}
                      onClick={() => void onDecision(action.id)}
                    >
                      {decisionLoading === action.id ? (locale.startsWith('ar') ? 'جارٍ الحفظ' : 'Saving') : locale.startsWith('ar') ? action.ar : action.label}
                    </Button>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {opsCopy.youCanViewThisExceptionDecision}
                </p>
              )}
            </DetailSection>
            <DetailSection title={opsCopy.auditTrail} icon={FileText}>
              {event.review?.reviewedAt ? (
                <div className="border-border rounded-md border p-3 text-sm">
                  <div className="font-medium">
                    {term(event.review.decision ?? event.status)}
                  </div>
                  <div className="text-muted-foreground mt-1">
                    {formatDateTime(event.review.reviewedAt)}
                  </div>
                  {event.review.reviewedBy ? (
                    <details className="text-muted-foreground mt-2 text-xs">
                      <summary>{locale.startsWith('ar') ? 'تفاصيل استكشاف الأخطاء' : 'Troubleshooting details'}</summary>
                      <div>{locale.startsWith('ar') ? 'مرجع المراجع' : 'Reviewer reference'}: {event.review.reviewedBy}</div>
                    </details>
                  ) : null}
                  {event.review.note ? (
                    <div className="text-muted-foreground mt-2">{event.review.note}</div>
                  ) : null}
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {opsCopy.noHumanDecisionRecordedYet}
                </p>
              )}
            </DetailSection>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function DetailSection({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border rounded-md border p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Icon className="h-4 w-4" />
        {title}
      </h3>
      <div className="text-sm leading-6">{children}</div>
    </section>
  );
}

function Fact({ label, value }: { label: string; value?: string }) {
  return (
    <div className="mb-2">
      <div className="text-muted-foreground text-xs uppercase">{label}</div>
      <div className="font-medium">{value || '-'}</div>
    </div>
  );
}

function ReportSheet({
  open,
  onOpenChange,
  report,
  loading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: OperationsReport | null;
  loading: boolean;
}) {
  const { term } = useLedgerLabels();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{opsCopy.operationsReport}</SheetTitle>
          <SheetDescription>{opsCopy.moduleScopedPreviewExportEmailHooks}</SheetDescription>
        </SheetHeader>
        <div className="mt-4 grid gap-4">
          {loading ? (
            <EmptyState
              title={opsCopy.generatingPreview}
              message="The backend is building the report scope."
            />
          ) : !report ? (
            <EmptyState
              title={opsCopy.noReportGenerated}
              message="Generate a report preview from the Reports tab."
            />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Metric
                  label={opsCopy.total}
                  value={report.preview?.totalExceptions ?? 0}
                  icon={FileText}
                  tone="blue"
                />
                <Metric
                  label={opsCopy.open}
                  value={report.preview?.openExceptions ?? 0}
                  icon={AlertTriangle}
                  tone="amber"
                />
                <Metric
                  label={opsCopy.resolved}
                  value={report.preview?.resolvedExceptions ?? 0}
                  icon={CheckCircle2}
                  tone="emerald"
                />
                <Metric
                  label={opsCopy.billingPending}
                  value={report.preview?.billingPending ?? 0}
                  icon={FileText}
                  tone="amber"
                />
              </div>
              <div className="border-primary/20 bg-primary/10 text-primary rounded-md border px-3 py-2 text-sm">
                {opsCopy.amountStatus}
                {term(report.preview?.amountStatus)}
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

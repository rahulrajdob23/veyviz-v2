'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { AlertFacetBucket, AlertSavedFilters } from '@veyviz/contracts';
import type { AlertTaxonomyEntry, AlertTypeDefinition } from '@veyviz/shared';
import { Search, Play, X, Pin, Radio, RefreshCw, ChevronRight, Maximize2, Minus, Camera, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess, LIVE_PTZ_ACCESS } from '@/lib/access-control';
import { useCameras } from '@/hooks/use-mock-data';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { isTopLevelMenuVisible } from '@/lib/menu-config';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { IncidentSummaryDetails } from '@/components/alerts/incident-summary-details';
import { AlertReplayBadge } from '@/components/alerts/alert-replay-badge';
import { selectAlertEvidenceMediaForAlert } from '@/lib/media-proxy-url';
import { extractAiRuleAlertExportFields, resolveReadableAlertSummary } from '@/lib/ai-rule-alert-summary';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import PTZPad from '@/components/PTZPad';
import { Link } from '@/i18n/navigation';
import { formatCustomerDeliveryTruth, customerRecipientLabel, type DeliveryProof } from '@/lib/delivery-truth';
import { alertKey, alertTime, applyTriage, bucketFor, rollingView, workspaceSearch, SEVERITIES, WINDOWS,
  type WorkspaceAlert, type WorkspaceFilters, type TopologyKind } from './workspace-state';
import type { IncidentDetail, useAlertsWorkspace } from './use-alerts-workspace';
import { alertRecordingSearch } from '@/components/recordings/alert-recording-handoff';
import styles from './workspace.module.css';
import { IncidentTaskEntry } from './incident-task-entry';
import { ManualIncidentEntry } from './manual-incident-entry';
import {PolicyResponseDetails} from './policy-response-details';

type WorkspaceData = ReturnType<typeof useAlertsWorkspace>;
export type TopologyOption = { id: string; kind: TopologyKind; label: string; parent?: string; unassigned?: boolean };
type Taxonomy = AlertTaxonomyEntry & { id?: string; iconKey?: string; shortName?: string };
type Props = { data: WorkspaceData; filters: WorkspaceFilters; onFilters: (patch: Partial<WorkspaceFilters>, replace?: boolean) => void;
  onReset: () => void; taxonomy: Taxonomy[]; taxonomyTrusted: boolean; onTaxonomyChanged: () => void;
  taxonomyLoading?: boolean;
  topology: TopologyOption[]; selected: WorkspaceAlert | null; onSelect: (row: WorkspaceAlert) => void;
  scopeWarning?: string; linked: boolean; onExitLinked: () => void };

const shortSeverity = { critical: 'C', high: 'H', medium: 'M', low: 'L' };
const TAXONOMY_ICONS: Record<string, string> = { alert: '⚠', fire: '🔥', intrusion: '🚧', forklift: '🚜', ppe: '🦺', person: '🚶', camera: '📷', vehicle: '🚗', crowd: '👥', perimeter: '🚧', watchlist: '◉', operational: '⚙', suspicious: '◈' };
function taxonomyIcon(key?: string) { return key ? TAXONOMY_ICONS[key] ?? '◈' : '◈'; }
function totalBucket(buckets: AlertFacetBucket[] | undefined): AlertFacetBucket | undefined {
  if (!buckets) return undefined;
  return buckets.reduce((all, bucket) => ({ id: 'all', count: all.count + bucket.count,
    critical: all.critical + bucket.critical, high: all.high + bucket.high,
    medium: all.medium + bucket.medium, low: all.low + bucket.low }),
  { id: 'all', count: 0, critical: 0, high: 0, medium: 0, low: 0 });
}
function SplitCounts({ bucket }: { bucket?: AlertFacetBucket }) {
  const w = useTranslations('alertsWorkspace');
  return <span className={styles.splitCounts} aria-label={bucket ? w('counts', { critical: bucket.critical, high: bucket.high, medium: bucket.medium, low: bucket.low }) : w('countsUnavailable')}>
    {SEVERITIES.map((severity) => <span key={severity} className={styles[severity]}>{shortSeverity[severity]}:{bucket ? bucket[severity] : '—'}</span>)}
  </span>;
}
function FacetPill({ label, bucket, active, onClick, onRemove, onPin, mono = false }: {
  label: string; bucket?: AlertFacetBucket; active?: boolean; onClick: () => void;
  onRemove?: () => void; onPin?: () => void; mono?: boolean;
}) {
  const w = useTranslations('alertsWorkspace');
  return <div className={cn(styles.facetPill, active && styles.selected)}>
    <button type="button" onClick={onClick} aria-pressed={active} className={cn(styles.pillMain, mono && styles.mono)}>
      <span className={styles.pillLabel}>{label} <span className={styles.pillTotal}>{bucket?.count ?? '—'}</span></span>
      <SplitCounts bucket={bucket} />
    </button>
    {onRemove && <button type="button" aria-label={w('unpin', { label })} className={styles.pillRemove} onClick={onRemove}><X size={10} /></button>}
    {onPin && <button type="button" aria-label={w('pin', { label })} className={styles.pillRemove} onClick={onPin}><Pin size={10} /></button>}
  </div>;
}
function SeverityBadge({ severity }: { severity: string }) {
  const a = useTranslations('alerts');
  return <span className={cn(styles.severityBadge, styles[severity] ?? styles.medium)}>{shortSeverity[severity as keyof typeof shortSeverity] ?? '·'} · {a(`severity.${severity}`)}</span>;
}
function StatusBadge({ row }: { row: WorkspaceAlert }) {
  const w = useTranslations('alertsWorkspace');
  const status = row.triageStatus ?? 'new';
  return <span className={cn(styles.statusBadge, status === 'resolved' && styles.resolved, status === 'acknowledged' && styles.acknowledged)}
    title={status === 'new' ? w('activeHelp') : undefined}>{w(status === 'new' ? 'active' : status === 'acknowledged' ? 'acknowledged' : 'resolved')}</span>;
}
function Panel({ title, after, children, className }: { title: ReactNode; after?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cn(styles.facetPanel, className)}><div className={styles.facetHeading}><h2>{title}</h2>{after}</div>{children}</section>;
}

export function AlertsWorkspace({ data, filters, onFilters, onReset, taxonomy, taxonomyTrusted, onTaxonomyChanged,
  taxonomyLoading = false, topology, selected, onSelect, scopeWarning, linked, onExitLinked }: Props) {
  const { access, loading: accessLoading } = useEffectiveAccess();
  const menuConfig = useMenuConfig();
  const locale = useLocale();
  const w = useTranslations('alertsWorkspace');
  const a = useTranslations('alerts');
  const d = useTranslations('dashboard');
  const [mobileTab, setMobileTab] = useState<'queue' | 'inspector'>('queue');
  const [topologyLevel, setTopologyLevel] = useState<TopologyKind | 'hotspot'>('hotspot');
  const [dialog, setDialog] = useState<'types' | 'topology' | 'save' | 'taxonomy' | null>(null);
  const [catalogueQuery, setCatalogueQuery] = useState('');
  const [omniOpen, setOmniOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [viewIcon, setViewIcon] = useState('📌');
  const viewDraftId = useRef<string | null>(null);
  const [liveRow, setLiveRow] = useState<WorkspaceAlert | null>(null);
  const [liveOwner, setLiveOwner] = useState('');
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [snapshotFailed, setSnapshotFailed] = useState(false);
  const [snapshotLoading, setSnapshotLoading] = useState(true);
  const snapshotTrigger = useRef<HTMLButtonElement | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [playingClip, setPlayingClip] = useState(false);
  const clipTarget = useRef<string | null>(null);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [clipFailed, setClipFailed] = useState(false);
  const [mediaRetry, setMediaRetry] = useState(0);
  const inspectorRef = useRef<HTMLElement | null>(null);
  const facets = data.facets?.dimensions;
  const typesByKey = new Map(taxonomy.map((entry) => [entry.key, entry]));
  const typeLabel = (key: string) => typesByKey.get(key)?.shortName || typesByKey.get(key)?.label || key.replaceAll('_', ' ');
  const topologyLabel = (kind: TopologyKind, id: string, unassigned?: boolean) => unassigned ? w('unassigned', { kind: w(({ site: 'sites', floor: 'floors', zone: 'zones', camera: 'cameras' })[kind]) }) : topology.find((item) => item.kind === kind && item.id === id)?.label
    || bucketFor(facets?.topology, id, kind)?.label || id;
  const allTypes = totalBucket(facets?.type);
  const allCategories = totalBucket(facets?.category);
  const allCriticality = totalBucket(facets?.severity);
  const topologyBuckets = facets?.topology.filter((bucket) => bucket.kind === 'camera');
  const allTopology = totalBucket(topologyBuckets);
  const pinnedTypes = data.preferences.typePins;
  const railTypes = [...new Set([...pinnedTypes, ...(filters.type ? [filters.type] : []),
    ...(facets?.type.slice().sort((a, b) => b.count - a.count).slice(0, 5).map((bucket) => bucket.id) ?? [])])];
  const topologyCandidates = topologyLevel === 'hotspot' ? facets?.topology ?? [] : [
    ...topology.filter((item) => item.kind === topologyLevel).map((item) => bucketFor(facets?.topology, item.id, item.kind)).filter((item): item is AlertFacetBucket => Boolean(item)),
    ...(facets?.topology.filter((bucket) => bucket.kind === topologyLevel && bucket.unassigned) ?? []),
  ];
  const railTopology = topologyCandidates.filter((bucket) => topologyLevel === 'hotspot' || bucket.kind === topologyLevel)
    .slice().sort((a, b) => b.count - a.count).slice(0, 12);
  for (const pin of data.preferences.topologyPins) {
    if (!pin.unassigned && !topology.some((item) => item.id === pin.id && item.kind === pin.kind)) continue;
    if (!railTopology.some((bucket) => bucket.id === pin.id && bucket.kind === pin.kind && Boolean(bucket.unassigned) === Boolean(pin.unassigned))) {
      const bucket = bucketFor(facets?.topology, pin.id, pin.kind, pin.unassigned);
      if (bucket) railTopology.unshift(bucket);
    }
  }
  const selectedTopology = filters.topologyKind && filters.topologyId ? { kind: filters.topologyKind, id: filters.topologyId, unassigned: filters.topologyUnassigned }
    : filters.cameraId ? { kind: 'camera' as const, id: filters.cameraId } : filters.zoneId ? { kind: 'zone' as const, id: filters.zoneId }
      : filters.floorId ? { kind: 'floor' as const, id: filters.floorId } : filters.siteId ? { kind: 'site' as const, id: filters.siteId } : null;
  if (selectedTopology && !railTopology.some((bucket) => bucket.id === selectedTopology.id && bucket.kind === selectedTopology.kind && Boolean(bucket.unassigned) === Boolean(selectedTopology.unassigned))) {
    const bucket = bucketFor(facets?.topology, selectedTopology.id, selectedTopology.kind, selectedTopology.unassigned);
    if (bucket && (selectedTopology.unassigned || topology.some((item) => item.id === selectedTopology.id && item.kind === selectedTopology.kind))) railTopology.unshift(bucket);
  }
  const windowLabel = (milliseconds: number) => milliseconds >= 86_400_000 ? w('daysWindow', { count: Math.round(milliseconds / 86_400_000) }) : w('hoursWindow', { count: Math.round(milliseconds / 3_600_000) });
  const currentWindow = windowLabel(filters.windowMs);
  const ago = (timestamp: number) => {
    if (!Number.isFinite(timestamp)) return w('timeUnavailable');
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    return seconds < 60 ? w('agoSeconds', { count: seconds }) : seconds < 3600 ? w('agoMinutes', { count: Math.floor(seconds / 60) })
      : seconds < 86400 ? w('agoHours', { hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds % 3600 / 60) }) : w('agoDays', { count: Math.floor(seconds / 86400) });
  };
  const locationLabel = filters.topologyKind && filters.topologyId ? topologyLabel(filters.topologyKind, filters.topologyId, filters.topologyUnassigned)
    : filters.cameraId ? topologyLabel('camera', filters.cameraId)
      : filters.zoneId ? topologyLabel('zone', filters.zoneId) : filters.floorId ? topologyLabel('floor', filters.floorId)
        : filters.siteId ? topologyLabel('site', filters.siteId) : w('allLocations');
  const scopeLabel = `${locationLabel} · ${filters.category ? d(filters.category === 'suspicious' ? 'common.categorySuspicious' : 'common.categoryOperational') : w('allCategories')}${filters.type ? ` · ${typeLabel(filters.type)}` : w('andTypes')} · ${filters.olderCritical ? w('olderWindow', { window: currentWindow }) : filters.from && filters.to ? w('customWindow') : w('lastWindow', { window: currentWindow })}`;
  const canLive = !accessLoading && hasAccess(access, { any: ['camera.streams.read'] });
  const canTriage = !accessLoading && hasAccess(access, { any: ['alerts.alerts.write'] });
  const manualCamera = selectedTopology?.kind === 'camera' && !selectedTopology.unassigned ? topology.find(item => item.kind === 'camera' && item.id === selectedTopology.id && item.label.trim()) : undefined;
  const canConfigureTypes = !accessLoading && access?.roles?.includes('admin') && hasAccess(access, { any: ['alerts.types.configure'] });
  const canOpenLedger = !accessLoading && isTopLevelMenuVisible(menuConfig, access, 'operationsLedger');
  const selectedDetail = selected ? { ...selected, ...(data.detail ?? {}), id: selected.id,
    incidentId: selected.incidentId, incidentStatus: data.detail?.status ?? selected.incidentStatus,
    incidentSummary: data.detail?.summary ?? selected.incidentSummary } as WorkspaceAlert : null;
  const linkedEvent = linked && filters.alertId && data.detail?.sourceEvents?.find((event) => event.id === filters.alertId);
  const evidence = selectedDetail ? selectAlertEvidenceMediaForAlert(selectedDetail) : {};
  const selectedTitle = selectedDetail ? resolveReadableAlertSummary(selectedDetail.incidentSummary, selectedDetail.payloadShort,
    selectedDetail.payload?.summary) || typeLabel(selectedDetail.type) : '';
  const select = (row: WorkspaceAlert) => { clipTarget.current = null; setPlayingClip(false); onSelect(row); setMobileTab('inspector'); };
  const play = (row: WorkspaceAlert) => { clipTarget.current = row.id; onSelect(row); setPlayingClip(true); setClipFailed(false); setMediaRetry(0); setMobileTab('inspector'); };
  const durationLabel = (row: WorkspaceAlert) => { const seconds = durations[row.id]; return Number.isFinite(seconds) ? `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}` : undefined; };
  const openLive = (row: WorkspaceAlert) => { setLiveOwner(data.owner); setLiveRow(row); };
  const triageIncident: WorkspaceData['triage'] = async (row, status) => {
    const receipt = await data.triage(row, status);
    if (receipt) setLiveRow((previous) => previous && alertKey(previous) === receipt.incidentId ? applyTriage(previous, receipt) : previous);
    return receipt;
  };
  const changeTopology = (kind?: TopologyKind, id?: string, unassigned?: boolean, clearQuery = false) => {
    if (!kind || selectedTopology?.kind === kind && selectedTopology.id === id && Boolean(selectedTopology.unassigned) === Boolean(unassigned)) {
      onFilters({ siteId: undefined, topologyKind: undefined, topologyId: undefined, topologyUnassigned: undefined, cameraId: undefined, floorId: undefined, zoneId: undefined, ...(clearQuery ? { query: undefined } : {}) });
      setDialog(null); setOmniOpen(false); return;
    }
    const selectSite = kind === 'site' && id && !unassigned;
    onFilters({ ...(selectSite ? { siteId: id } : {}), topologyKind: selectSite ? undefined : kind,
      topologyId: selectSite ? undefined : id, topologyUnassigned: unassigned || undefined, cameraId: undefined, floorId: undefined, zoneId: undefined,
      ...(clearQuery ? { query: undefined } : {}) });
    setDialog(null); setOmniOpen(false);
  };
  const setType = (type?: string) => { onFilters({ type }); setDialog(null); setOmniOpen(false); };
  const catalogueTypes = taxonomy.filter((entry) => `${entry.label} ${entry.key}`.toLowerCase().includes(catalogueQuery.toLowerCase()));
  const permittedTopology: TopologyOption[] = [...topology, ...(facets?.topology.filter((bucket) => bucket.unassigned && bucket.kind).map((bucket) => ({ id: bucket.id, kind: bucket.kind!, label: topologyLabel(bucket.kind!, bucket.id, true), unassigned: true })) ?? [])];
  const catalogueTopology = permittedTopology.filter((item) => (topologyLevel === 'hotspot' || item.kind === topologyLevel)
    && `${item.label} ${item.id} ${item.parent ?? ''}`.toLowerCase().includes(catalogueQuery.toLowerCase()));
  const omniResults = filters.query?.trim() ? [
    ...taxonomy.filter((entry) => `${entry.label} ${entry.key}`.toLowerCase().includes(filters.query!.toLowerCase()))
      .slice(0, 8).map((entry) => ({ id: `type:${entry.key}`, label: entry.label, kind: w('alertType'), pick: () => onFilters({ type: entry.key, query: undefined }) })),
    ...topology.filter((item) => `${item.label} ${item.id}`.toLowerCase().includes(filters.query!.toLowerCase()))
      .slice(0, 12).map((item) => ({ id: `${item.kind}:${item.id}`, label: item.label, kind: w(({ site: 'sites', floor: 'floors', zone: 'zones', camera: 'cameras' })[item.kind]),
        pick: () => changeTopology(item.kind, item.id, item.unassigned, true) })),
  ] : [];

  useEffect(() => { setPlayingClip(clipTarget.current === selected?.id); clipTarget.current = null; setClipFailed(false); setMediaRetry(0); setSnapshotOpen(false); setSnapshotFailed(false); setSnapshotLoading(true); setAuditOpen(false); }, [selected?.id]);
  useEffect(() => { if (!canLive) setLiveRow(null); }, [canLive]);
  useEffect(() => { setLiveRow(null); }, [data.owner]);
  useEffect(() => { if (mobileTab === 'inspector' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width:1023px)').matches) inspectorRef.current?.focus({ preventScroll: true }); }, [mobileTab]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOmniOpen(false); if (!dialog && !snapshotOpen) setLiveRow(null); }
    };
    window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape);
  }, [dialog, snapshotOpen]);
  const pinType = async (type: string, remove = false) => { if (await data.savePreferences([{ op: remove ? 'unpinType' : 'pinType', type }]) && remove && filters.type === type) setType(); };
  const pinTopology = async (kind: TopologyKind, id: string, remove = false, unassigned?: boolean) => {
    if (await data.savePreferences([{ op: remove ? 'unpinTopology' : 'pinTopology', topology: { kind, id, ...(unassigned ? { unassigned: true as const } : {}) } }])
      && remove && selectedTopology?.kind === kind && selectedTopology.id === id && Boolean(selectedTopology.unassigned) === Boolean(unassigned)) changeTopology();
  };
  const saveView = async () => {
    if (!viewName.trim()) return;
    const id = viewDraftId.current ?? crypto.randomUUID(); viewDraftId.current = id;
    const rolling = rollingView(filters);
    // Deep-link-only filters are never saved as a rolling account view.
    const { tag: _tag, timeBasis: _basis, ...savedFilters } = rolling;
    if (await data.savePreferences([{ op: 'saveView', view: { id, label: `${viewIcon} ${viewName.trim()}`.slice(0, 80), filters: savedFilters as AlertSavedFilters } }])) {
      setDialog(null); setViewName(''); viewDraftId.current = null;
    }
  };
  const liveQueueRow = liveRow ? data.rows.find((row) => alertKey(row) === alertKey(liveRow)) : undefined;
  const floatingRow = liveRow && (!liveQueueRow || (liveRow.triageVersion ?? 0) > (liveQueueRow.triageVersion ?? 0)) ? liveRow : liveQueueRow;
  return <div className={styles.workspace} data-testid="alerts-workspace">
    <header className={styles.toolbar}>
      <div className={styles.toolbarLeft}><h1>{d('alertsPanel.alerts')}</h1><span className={cn(styles.connection, !data.connected && styles.connectionPaused)}
        data-testid="alerts-sync-status" data-stale={!data.connected} role="status"><i />{data.connected ? a('live.badge') : w('connecting')}</span>
        {!accessLoading && hasAccess(access, { any: ['alerts.response_policies.read'] }) && access?.roles?.some((role) => role === 'admin' || role === 'viewer') &&
          <Link className={styles.textButton} href="/alerts/response-policies">{locale.startsWith('ar') ? 'سياسات الاستجابة' : 'Response policies'}</Link>}
        <div className={styles.savedViews}><span className={styles.eyebrow}>{w('savedPins')}</span>
          <button className={cn(styles.savedView, !filters.severity && !filters.category && !filters.type && !selectedTopology && !filters.query && !filters.triageStatus && !filters.olderCritical && styles.selected)} type="button" onClick={onReset}>◎ {w('allPermitted')} ({windowLabel(7_200_000)})</button>
          {!data.preferences.removedDefaultViewIds.includes('sv-crit') && <span className={cn(styles.savedView, filters.severity === 'critical' && !filters.category && !filters.type && !selectedTopology && !filters.query && !filters.olderCritical && styles.selected)}><button type="button" onClick={() => onFilters({ windowMs: 7_200_000, severity: 'critical', siteId: undefined }, true)}>🔥 {w('allCritical', { window: windowLabel(7_200_000) })}</button>
            <button type="button" aria-label={w('removeView', { label: w('allCritical', { window: '2h' }) })} disabled={!data.preferencesReady || data.savingPreferences} onClick={() => void data.savePreferences([{ op: 'removeView', id: 'sv-crit' }])}><X size={10} /></button></span>}
          {data.preferences.savedViews.map((view) => <span className={cn(styles.savedView, workspaceSearch(rollingView(filters)) === workspaceSearch(view.filters) && styles.selected)} key={view.id}>
            <button type="button" onClick={() => onFilters({ ...view.filters, from: undefined, to: undefined, alertId: undefined }, true)}>{view.label}</button>
            <button type="button" aria-label={w('removeView', { label: view.label })} disabled={data.savingPreferences} onClick={() => void data.savePreferences([{ op: 'removeView', id: view.id }])}><X size={10} /></button>
          </span>)}
          <button type="button" className={styles.textButton} disabled={!data.preferencesReady} onClick={() => { viewDraftId.current = crypto.randomUUID(); setDialog('save'); setViewName(''); setViewIcon('📌'); }}>{w('pinCurrent')}</button>
          {(data.preferences.removedDefaultViewIds.length > 0 || data.preferences.savedViews.length > 0) && <button type="button" className={styles.textButton} disabled={data.savingPreferences} onClick={() => void data.savePreferences([{ op: 'restoreDefaultViews' }])} title={w('restoreHelp')}>{w('restore')}</button>}
        </div>
      </div>
      {canTriage && data.owner && manualCamera && <ManualIncidentEntry key={JSON.stringify([data.owner, manualCamera.id])} owner={data.owner} cameraId={manualCamera.id} cameraName={manualCamera.label} onCreated={(incidentId, eventId) => { data.refresh(); onFilters({ alertId: eventId, incidentId }, true); }} />}
      <div className={styles.toolbarRight}>
        <div className={styles.search}><Search size={13} /><input aria-label={w('jumpLabel')} placeholder={w('jumpPlaceholder')} value={filters.query ?? ''}
          maxLength={500} onFocus={() => setOmniOpen(true)} onBlur={() => setTimeout(() => setOmniOpen(false), 150)}
          onChange={(event) => { onFilters({ query: event.target.value || undefined }); setOmniOpen(true); }} />
          {omniOpen && omniResults.length > 0 && <div className={styles.searchResults} role="listbox" aria-label={w('jumpResults')}>
            {omniResults.map((result) => <button type="button" key={result.id} onClick={() => { result.pick(); setOmniOpen(false); }}><span>{result.label}</span><small>{result.kind}</small></button>)}
          </div>}
        </div>
        <div className={styles.segmented}>{WINDOWS.map((window) => <button type="button" key={window.label} className={cn(filters.windowMs === window.value && !filters.from && styles.active)}
          aria-pressed={filters.windowMs === window.value && !filters.from} onClick={() => onFilters({ windowMs: window.value, from: undefined, to: undefined })}>{windowLabel(window.value)}</button>)}</div>
      </div>
    </header>

    <div className={styles.facetArea}>
      <div className={styles.facetGrid} aria-label="Multi-dimensional alert facets">
        <Panel title={<>1. {w('criticality')} <small>(C·H·M·L)</small></>} className={styles.criticalityPanel}
          after={<button type="button" className={cn(styles.olderCritical, filters.olderCritical && styles.olderSelected)} aria-pressed={Boolean(filters.olderCritical)}
            title={w('olderCriticalHelp')} onClick={() => onFilters(filters.olderCritical ? { olderCritical: undefined } : { olderCritical: true, severity: undefined })}>{w('olderCritical', { count: data.facets?.olderCriticalCount ?? '—' })}</button>}>
          <div className={styles.severityGrid}><button type="button" className={cn(styles.severityPill, !filters.severity && styles.selected)} aria-pressed={!filters.severity}
            onClick={() => onFilters({ severity: undefined, olderCritical: undefined })}><span>{w('all')}</span><strong>{allCriticality?.count ?? '—'}</strong></button>
            {SEVERITIES.map((severity) => <button type="button" key={severity} className={cn(styles.severityPill, styles[severity], filters.severity === severity && styles.selected)}
              aria-label={`${a(`severity.${severity}`).toLocaleLowerCase(locale)} ${d('alertsPanel.alerts').toLocaleLowerCase(locale)}`} aria-pressed={filters.severity === severity} onClick={() => onFilters({ severity: filters.severity === severity ? undefined : severity, olderCritical: undefined })}>
              <span>{shortSeverity[severity]}<i /></span><strong>{bucketFor(facets?.severity, severity)?.count ?? '—'}</strong></button>)}
          </div>
        </Panel>
        <Panel title={`2. ${a('filters.category')}`} className={styles.categoryPanel} after={<small>{w('split')}</small>}>
          <div className={styles.categoryGrid}><FacetPill label={w('all')} bucket={allCategories} active={!filters.category} onClick={() => onFilters({ category: undefined })} />
            {(['suspicious', 'operational'] as const).map((category) => <FacetPill key={category} label={category === 'suspicious' ? `◈ ${w('suspiciousShort')}` : `⚙ ${w('operationalShort')}`}
              bucket={bucketFor(facets?.category, category)} active={filters.category === category} onClick={() => onFilters({ category: filters.category === category ? undefined : category })} />)}</div>
        </Panel>
        <Panel title={<>3. {w('alertType')} <small>({w('rules', { count: taxonomyLoading && !taxonomy.length ? '—' : taxonomy.length })})</small></>} className={styles.typePanel}
          after={<span className={styles.inlineActions}>{canConfigureTypes && <button type="button" className={styles.iconButton} onClick={() => setDialog('taxonomy')}>{w('taxonomyIcon')}</button>}
            <button type="button" className={styles.textButton} onClick={() => { setDialog('types'); setCatalogueQuery(''); }}>{w('catalogue')} <b>+{Math.max(0, taxonomy.length - railTypes.length)}</b></button></span>}>
          <div className={styles.facetRail}><FacetPill label={w('allTypes')} bucket={allTypes} active={!filters.type} onClick={() => setType()} />
            {railTypes.map((type) => <FacetPill key={type} label={`${taxonomyIcon(typesByKey.get(type)?.iconKey)} ${typeLabel(type)}`} bucket={bucketFor(facets?.type, type)}
              active={filters.type === type} onClick={() => setType(filters.type === type ? undefined : type)}
              onRemove={pinnedTypes.includes(type) ? () => pinType(type, true) : undefined}
              onPin={!pinnedTypes.includes(type) && data.preferencesReady ? () => pinType(type) : undefined} />)}
          </div>
        </Panel>
        <Panel title={<span className={styles.topologyTabs}>{(['hotspot', 'site', 'floor', 'zone', 'camera'] as const).map((level) => <button type="button" key={level}
          aria-pressed={topologyLevel === level} className={cn(topologyLevel === level && styles.active)} onClick={() => setTopologyLevel(level)}>
          {w(({ hotspot: 'hotspots', site: 'sites', floor: 'floors', zone: 'zones', camera: 'cameras' })[level])}</button>)}</span>} className={styles.topologyPanel}
          after={<button type="button" className={styles.textButton} onClick={() => { setDialog('topology'); setCatalogueQuery(''); }}>{w('all')} {topology.length.toLocaleString(locale)} →</button>}>
          <div className={styles.facetRail}><FacetPill label={w('allPermitted')} bucket={allTopology} active={!selectedTopology}
            onClick={() => changeTopology()} />
            {railTopology.map((bucket) => { const pinned = data.preferences.topologyPins.some((pin) => pin.kind === bucket.kind && pin.id === bucket.id && Boolean(pin.unassigned) === Boolean(bucket.unassigned));
              return <FacetPill key={`${bucket.kind}:${bucket.id}:${Boolean(bucket.unassigned)}`} label={topologyLabel(bucket.kind!, bucket.id, bucket.unassigned)} bucket={bucket}
                active={selectedTopology?.id === bucket.id && selectedTopology.kind === bucket.kind && Boolean(selectedTopology.unassigned) === Boolean(bucket.unassigned)} onClick={() => changeTopology(bucket.kind, bucket.id, bucket.unassigned)}
                onRemove={pinned ? () => pinTopology(bucket.kind!, bucket.id, true, bucket.unassigned) : undefined}
                onPin={!pinned && data.preferencesReady ? () => pinTopology(bucket.kind!, bucket.id, false, bucket.unassigned) : undefined} />; })}
          </div>
        </Panel>
      </div>
      <div className={styles.scopeStrip}><div className={styles.scopeDescription} data-testid="alerts-site-scope"><span>{w('scope')}</span> {scopeLabel}
        <button type="button" className={styles.textButton} onClick={onReset}>{w('reset')}</button></div>
        <div className={styles.scopeActions}><span className={styles.legend}>{w('legend')} {SEVERITIES.map((severity) => <span key={severity} className={styles[severity]}>{shortSeverity[severity]}={a(`severity.${severity}`)}</span>)}</span>
          <div className={styles.segmented}>{([{ label: w('all'), value: undefined }, { label: w('active'), value: 'new' }, { label: w('ackShort'), value: 'acknowledged' }, { label: w('resolved'), value: 'resolved' }] as const).map((status) => <button type="button" key={status.label}
            className={cn(filters.triageStatus === status.value && styles.active)} aria-pressed={filters.triageStatus === status.value} title={status.value === 'new' ? w('unreviewedHelp') : undefined}
            onClick={() => onFilters({ triageStatus: status.value })}>{status.label}</button>)}</div>
          <div className={cn(styles.segmented, styles.mobileTabs)}>{(['queue', 'inspector'] as const).map((tab) => <button type="button" className={cn(mobileTab === tab && styles.active)} key={tab}
            onClick={() => { setMobileTab(tab); if (tab === 'inspector') inspectorRef.current?.focus({ preventScroll: true }); }}>{w(tab)}</button>)}</div>
        </div>
      </div>
    </div>
    {(scopeWarning || data.error || !taxonomyTrusted && !taxonomyLoading || data.preferencesError) && <div className={styles.notice} role="alert">
      {scopeWarning || data.error || (!taxonomyTrusted && !taxonomyLoading ? w('catalogueUnavailable') : data.preferencesError)}
      {data.error && <button type="button" onClick={data.refresh}>{w('retry')}</button>}
      {data.preferencesError && <button type="button" onClick={data.reloadPreferences}>{w('reloadViews')}</button>}
    </div>}
    {linked && <div className={styles.notice}>{w('linkedNotice')} <button type="button" onClick={onExitLinked}>{w('returnQueue')}</button></div>}
    {(data.hasUpdates || data.refreshing) && <div className={styles.updateStrip} role="status">
      {data.refreshing ? <><RefreshCw size={12} className={styles.spinning} /> {w('refreshing')}{data.previousFilters ? ` — ${w('previousFilters')}` : ''}</>
        : <><Radio size={12} /> {w('newActivity')} <button type="button" onClick={data.refresh}>{w('refreshQueue')}</button></>}
    </div>}
    <div className={styles.mainPanes}>
      <section className={cn(styles.queue, mobileTab !== 'queue' && styles.mobileHidden)} aria-label={w('queueLabel')}>
        <div className={styles.queueHeader}><span>{w(linked ? 'showingAlert' : 'showingIncidents', { count: data.rows.length })}
          <small> {w('rawDetections', { count: data.meta?.detectionCount?.toLocaleString(locale) ?? '—' })}</small></span><span className={styles.queueHint}>{w('floatingHint')}</span></div>
        <div className={styles.queueRows} aria-busy={data.loading}>
          {!data.rows.length && <div className={styles.emptyState}>{data.loading ? <><RefreshCw size={20} className={styles.spinning} /> {w('loadingIncidents')}</>
            : <><AlertTriangle size={22} />{w('empty')}<button type="button" onClick={onReset}>{w('broaden')}</button></>}</div>}
          {data.rows.map((row) => { const media = selectAlertEvidenceMediaForAlert(row); const title = resolveReadableAlertSummary(row.incidentSummary, row.payloadShort, row.payload?.summary) || typeLabel(row.type);
            return <article className={cn(styles.queueRow, selected && alertKey(selected) === alertKey(row) && styles.queueSelected)} key={alertKey(row)}
              onClick={(event) => { if (!(event.target as HTMLElement).closest('button,a')) select(row); }}>
              <div className={styles.rowSelect}>
                <button type="button" className={styles.thumbnail} aria-label={w('playIncident', { title })} disabled={!media.videoUrl} onClick={() => play(row)}><AlertSnapshotImage src={media.imageUrl} alt={w('snapshotAlt', { camera: row.cameraName || a('fallback.camera') })} width={96} height={64}
                  className={styles.thumbnailImage} fallbackClassName={styles.thumbnailImage} fallbackLabel="" />
                  <span className={styles.thumbnailCamera}>{row.cameraName || a('fallback.camera')}</span><span className={styles.thumbnailDuration} title={durationLabel(row) ? undefined : w('durationUnavailable')}>{durationLabel(row) ?? '—'}</span><span className={styles.playDisc}><Play size={12} fill="currentColor" /></span>
                  <span className={styles.detectionCount}>{row.sourceKind === 'manual' ? (locale.startsWith('ar') ? 'بلاغ يدوي' : 'Manual report') : <>{row.detectionCount ?? 1} det</>}</span></button>
                <span className={styles.rowBody}><span className={styles.rowBadges}><SeverityBadge severity={row.severity} /><button type="button" className={styles.categoryBadge} disabled={!row.category}
                  onClick={() => onFilters({ category: row.category })}>{row.category ? d(row.category === 'suspicious' ? 'common.categorySuspicious' : 'common.categoryOperational') : w('categoryUnavailable')}</button><StatusBadge row={row} /><AlertReplayBadge alert={row} /></span>
                  <button type="button" data-testid={`alert-row-${row.id}`} className={styles.rowTitle} aria-label={w('inspect', { title })} aria-pressed={Boolean(selected && alertKey(selected) === alertKey(row))} onClick={() => select(row)}><span>{taxonomyIcon(typesByKey.get(row.type)?.iconKey)}</span> {title}</button>
                  <span className={styles.rowLocation}>{row.siteId ? <button type="button" onClick={() => changeTopology('site', row.siteId)}>{topologyLabel('site', row.siteId)}</button> : <span>{w('unassigned', { kind: a('filters.site') })}</span>} › {row.zoneId
                    ? <button type="button" onClick={() => changeTopology('zone', row.zoneId)}>{row.zoneName || topologyLabel('zone', row.zoneId)}</button>
                    : <button type="button" onClick={() => changeTopology('zone', 'unassigned', true)}>{w('unassigned', { kind: a('filters.zone') })}</button>} › <button type="button" className={styles.cameraBreadcrumb} onClick={() => changeTopology('camera', row.cameraId)}>{row.cameraName || displayResourceName(undefined, 'camera', locale)}</button></span>
                </span>
              </div>
              <div className={styles.rowEnd}><button type="button" className={styles.liveButton} disabled={!canLive || !row.cameraId} onClick={() => openLive(row)}>● {w('liveView')}</button><time dateTime={new Date(alertTime(row)).toISOString()}>{ago(alertTime(row))}</time></div>
            </article>; })}
          {data.meta?.hasMore && <div className={styles.loadMore}><button type="button" onClick={() => void data.loadMore()} disabled={data.loading || data.loadingMore}>{w(data.loadingMore ? 'loading' : 'loadMore')} <ChevronRight size={12} /></button></div>}
        </div>
      </section>
      <section key={selected ? alertKey(selected) : 'empty'} ref={inspectorRef} tabIndex={-1} className={cn(styles.inspector, mobileTab !== 'inspector' && styles.mobileHidden)} aria-label={w('inspectorLabel')} data-testid="alerts-inspector">
        {!selectedDetail ? <div className={styles.emptyState}><Camera size={26} /><strong>{w('chooseIncident')}</strong><span>{w('splitHelp')}</span></div>
          : <div className={styles.inspectorContent}>
            <header className={styles.incidentHeader}><div className={styles.incidentIdentity}><span className={styles.incidentId}>{selectedDetail.incidentId || selectedDetail.id}</span><SeverityBadge severity={selectedDetail.severity} /><span className={styles.categoryBadge}>{selectedDetail.category ? d(selectedDetail.category === 'suspicious' ? 'common.categorySuspicious' : 'common.categoryOperational') : w('categoryUnavailable')}</span><StatusBadge row={selectedDetail} /></div>
              <div className={styles.incidentActions}><button type="button" className={styles.liveButton} disabled={!canLive} onClick={() => openLive(selectedDetail)}>● {w('liveView')} ({selectedDetail.cameraName || a('fallback.camera')})</button>
                <button type="button" className={styles.ackButton} disabled={!canTriage || !selectedDetail.incidentId || data.detailLoading || !data.detail || Boolean(data.mutation) || selectedDetail.triageStatus === 'acknowledged' || selectedDetail.triageStatus === 'resolved'}
                  onClick={() => void triageIncident(selectedDetail, 'acknowledged')}>{w(data.mutation?.id === selectedDetail.incidentId && data.mutation?.target === 'acknowledged' ? 'saving' : 'acknowledge')}</button>
                <button type="button" className={styles.resolveButton} disabled={!canTriage || !selectedDetail.incidentId || data.detailLoading || !data.detail || Boolean(data.mutation) || selectedDetail.triageStatus === 'resolved'}
                  onClick={() => void triageIncident(selectedDetail, 'resolved')}>{w(data.mutation?.id === selectedDetail.incidentId && data.mutation?.target === 'resolved' ? 'saving' : 'resolve')}</button></div>
              <h2><span>{taxonomyIcon(typesByKey.get(selectedDetail.type)?.iconKey)}</span> {selectedTitle}</h2>
              {selectedDetail.triageStatus === 'resolved' && selectedDetail.incidentStatus === 'active' && <p className={styles.stillDetected}>{w('stillDetected')}</p>}
            </header>
            {data.mutationError && <p className={styles.notice} role="alert">{data.mutationError}</p>}
            {data.detailError && <p className={styles.notice} role="alert">{data.detailError} <button type="button" onClick={data.retryDetail}>{w('retry')}</button></p>}
            {selectedDetail.originalSeverity&&selectedDetail.originalSeverity!==selectedDetail.severity&&<p>{locale.startsWith('ar')?'خطورة المصدر الأصلية':'Original source severity'}: {selectedDetail.originalSeverity}</p>}
            {(selectedDetail.policyResponses ?? (selectedDetail.policyResponse ? [selectedDetail.policyResponse] : [])).map((response) =>
              <PolicyResponseDetails key={response.decisionId} value={response} locale={locale} onOpen={(incidentId,alertId)=>onFilters({incidentId,alertId},true)}/>)}
            <div className={styles.evidenceCard}><div className={styles.evidenceHeading}><span><i /> <b>{selectedDetail.cameraName || 'Camera'}</b> · {topologyLabel('site', selectedDetail.siteId ?? '')} › {selectedDetail.zoneName || w('unassigned', { kind: a('filters.zone') })}</span>
              <small>{w(playingClip ? 'recordedClip' : evidence.imageUrl ? 'stillSnapshot' : 'evidenceUnavailable')}</small></div>
              <div className={styles.evidenceViewport}>
                {playingClip && evidence.videoUrl ? <>{clipFailed ? <div className={styles.emptyState} role="alert">{w('clipUnavailable')}<button type="button" onClick={() => { setClipFailed(false); setMediaRetry((value) => value + 1); }}>{w('retry')}</button></div>
                  : <video key={`${selectedDetail.id}:${mediaRetry}`} src={`${evidence.videoUrl}${mediaRetry ? `?retry=${mediaRetry}` : ''}`} controls autoPlay playsInline className={styles.evidenceImage} onLoadedMetadata={(event) => { const duration = event.currentTarget.duration; if (Number.isFinite(duration) && duration >= 0) setDurations((previous) => ({ ...previous, [selectedDetail.id]: duration })); }} onError={() => setClipFailed(true)} />}</>
                  : <button type="button" className={styles.snapshotButton} disabled={!evidence.imageUrl} aria-label={d('alertSheet.openSnapshotPreview')} onClick={(event) => { snapshotTrigger.current = event.currentTarget; setSnapshotFailed(false); setSnapshotLoading(true); setMediaRetry(0); setSnapshotOpen(true); }}>
                    <AlertSnapshotImage src={evidence.imageUrl} alt={a('table.snapshotThumbnailAlt')} width={820} height={440} className={styles.evidenceImage} fallbackClassName={styles.evidencePlaceholder} fallbackLabel={w('snapshotUnavailable')} /></button>}
              </div>
              <div className={styles.evidenceControls}><div><button type="button" className={styles.clipButton} aria-label={w(playingClip ? 'showSnapshot' : 'playClip')} disabled={!evidence.videoUrl} onClick={() => { setPlayingClip(!playingClip); setClipFailed(false); setMediaRetry(0); }}><Play size={13} fill="currentColor" />{w(playingClip ? 'showSnapshot' : 'playClip')}{!playingClip && durationLabel(selectedDetail) && ` (${durationLabel(selectedDetail)})`}</button>
                <button type="button" className={styles.popoutButton} disabled={!canLive} onClick={() => openLive(selectedDetail)}>{w('popout')}</button></div><span>{selectedDetail.sourceKind === 'manual' ? (locale.startsWith('ar') ? 'بلاغ من الموظف' : 'Staff report') : w('deduplicated', { count: selectedDetail.detectionCount ?? 1 })}</span></div>
            </div>
            <section className={styles.inspectorCard}><h3>{w('pivotHeading')}</h3><div className={styles.pivotChips}>
              <button type="button" onClick={() => setType(selectedDetail.type)}>{w('filterType', { type: typeLabel(selectedDetail.type) })}</button>
              {selectedDetail.zoneId && <button type="button" onClick={() => changeTopology('zone', selectedDetail.zoneId)}>{w('filterZone', { zone: selectedDetail.zoneName || topologyLabel('zone', selectedDetail.zoneId) })}</button>}
              {selectedDetail.floorId && <button type="button" onClick={() => changeTopology('floor', selectedDetail.floorId)}>{w('filterFloor', { floor: selectedDetail.floorName || topologyLabel('floor', selectedDetail.floorId) })}</button>}
              <button type="button" onClick={() => changeTopology('camera', selectedDetail.cameraId)}>{w('isolate', { camera: selectedDetail.cameraName || a('fallback.camera') })}</button>
            </div></section>
            <section className={styles.inspectorCard}><div className={styles.cardHeading}><h3>{w('episodeHeading')}</h3><button type="button" className={styles.auditButton} onClick={() => setAuditOpen(!auditOpen)}>{w(auditOpen ? 'hideHistory' : 'viewHistory')}</button></div>
              {canOpenLedger && selectedDetail.incidentId && <Link href={`/operations-ledger?incidentId=${encodeURIComponent(selectedDetail.incidentId)}`} className={styles.auditButton}>{w('fullLedger')}</Link>}
              <p>{selectedDetail.sourceKind === 'manual' ? (locale.startsWith('ar') ? 'بلاغ يدوي.' : 'Manual staff report.') : w('episodeSummary', { count: selectedDetail.detectionCount ?? 1 })} {selectedDetail.incidentSummary || selectedTitle}</p>
              <div className={styles.episodeFacts}><div><span>{w('firstSeen')}</span><time>{selectedDetail.firstSeenAt ? new Date(selectedDetail.firstSeenAt).toLocaleTimeString(locale) : w('unavailable')}</time></div>
                <div><span>{w('latestSeen')}</span><time>{ago(alertTime(selectedDetail))}</time></div>{selectedDetail.sourceKind !== 'manual' && <div><span>{w('groupedTriggers')}</span><b>{w('detections', { count: selectedDetail.detectionCount ?? 1 })}</b></div>}</div>
              {linked && filters.alertId && selectedDetail.incidentId && data.detail && !data.detailLoading && !data.detailError && <div className={styles.auditHistory}>
                {linkedEvent ? <article data-testid="linked-alert-event"><strong>{selectedDetail.sourceKind === 'manual' ? (locale.startsWith('ar') ? 'البلاغ المرتبط' : 'Linked report') : (locale.startsWith('ar') ? 'التنبيه المرتبط' : 'Linked alert')}</strong>
                  {linkedEvent.severity && <SeverityBadge severity={linkedEvent.severity} />}<time>{new Date(linkedEvent.ts).toLocaleString(locale)}</time><p>{linkedEvent.summary}</p></article>
                  : <p role="status">{selectedDetail.sourceKind === 'manual' ? (locale.startsWith('ar') ? 'البلاغ المرتبط غير متاح.' : 'Linked report is unavailable.') : (locale.startsWith('ar') ? 'التنبيه المرتبط غير متاح.' : 'Linked alert is unavailable.')}</p>}
              </div>}
              {auditOpen && <div className={styles.auditHistory} aria-label={w('auditHistory')}>
                {data.detailLoading ? <p>{w('loadingHistory')}</p> : data.detail?.triageHistory?.length ? data.detail.triageHistory.map((entry) => <article key={entry.transitionId}>
                  <strong>{entry.targetStatus || entry.triageStatus}</strong><span>{entry.updatedBy || entry.actorId || w('operator')} · {entry.updatedAt || entry.createdAt || entry.occurredAt ? new Date(entry.updatedAt ?? entry.createdAt ?? entry.occurredAt!).toLocaleString(locale) : w('timeUnavailable')}</span>{entry.note && <p>{entry.note}</p>}</article>) : <p>{w('noTransitions')}</p>}
                {data.detail?.sourceEvents?.map((event, index) => <article key={event.id || `${event.ts}:${index}`}><time>{new Date(event.ts).toLocaleString(locale)}</time><p>{event.summary}</p>
                  {!data.detailLoading && !data.detailError && selectedDetail.incidentId && event.id?.trim() && <button type="button" className={styles.auditButton} onClick={() => onFilters({ alertId: event.id, incidentId: selectedDetail.incidentId }, true)}>{selectedDetail.sourceKind === 'manual' ? (locale.startsWith('ar') ? 'فتح هذا البلاغ' : 'Open this report') : (locale.startsWith('ar') ? 'فتح هذا التنبيه' : 'Open this alert')}</button>}</article>)}
                {!data.detailError && <small>{w('projectionPending')}</small>}
              </div>}
            </section>
            <IncidentSummaryDetails summary={undefined} ruleName={selectedDetail.presentation?.ruleName} drawingAreaName={selectedDetail.presentation?.drawingAreaName}
              drawingAreaReferenced={selectedDetail.presentation?.drawingAreaReferenced} payload={selectedDetail.payload} />
            {!accessLoading && hasAccess(access, { all: ['alerts.alerts.read', 'operations.ledger.read', 'operations.events.review'] }) && !data.loading && !data.error && !data.previousFilters && !data.detailLoading && !data.detailError && data.detail && selectedDetail.incidentId && data.detail.id === selectedDetail.incidentId && <IncidentTaskEntry key={`${data.owner}:${selectedDetail.incidentId}`} owner={data.owner} incidentId={selectedDetail.incidentId} incidentSiteId={selectedDetail.siteId} verifiedSiteId={data.detail.siteId} verifiedCameraId={data.detail.cameraId} />}
            {selected && <IncidentLinks row={selectedDetail} eventRow={selected} filters={filters}
              detail={!data.loading && !data.previousFilters && !data.error && !data.detailLoading && !data.detailError ? data.detail : null} />}
            <IncidentDeliveries key={JSON.stringify([data.owner, selectedDetail.incidentId ?? selectedDetail.id])} owner={data.owner} incidentId={selectedDetail.incidentId} eventId={selectedDetail.id} revision={data.detailRevision} />
            {selectedDetail.watchlistPersonId && <Link href={`/watchlist?personId=${encodeURIComponent(selectedDetail.watchlistPersonId)}`} className={styles.textButton}>{w('viewWatchlist')}</Link>}
          </div>}
      </section>
    </div>

    <Dialog open={Boolean(dialog)} onOpenChange={(open) => { if (!open) { setDialog(null); viewDraftId.current = null; } }}><DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
      <DialogHeader><DialogTitle>{w(dialog === 'save' ? 'saveTitle' : dialog === 'types' ? 'typeCatalogue' : dialog === 'taxonomy' ? 'taxonomyTitle' : 'allLocations')}</DialogTitle>
        <DialogDescription>{w(dialog === 'save' ? 'saveHelp' : dialog === 'taxonomy' ? 'taxonomyHelp' : 'catalogueHelp')}</DialogDescription></DialogHeader>
      {dialog === 'save' ? <form className={styles.dialogForm} onSubmit={(event) => { event.preventDefault(); void saveView(); }}><label htmlFor="alert-view-name">{w('viewName')}</label>
        <input id="alert-view-name" maxLength={80} autoFocus value={viewName} onChange={(event) => setViewName(event.target.value)} placeholder={w('viewPlaceholder')} />
        <label htmlFor="alert-view-icon">{w('pinIcon')}</label><select id="alert-view-icon" value={viewIcon} onChange={(event) => setViewIcon(event.target.value)}>{['📌', '🔥', '⚙️', '🛡️', '📍', '🎥', '🚜', '🦺'].map((icon) => <option key={icon} value={icon}>{icon}</option>)}</select>
        <p>{scopeLabel}</p>{data.preferencesError && <p role="alert">{data.preferencesError} <button type="button" onClick={data.reloadPreferences}>{w('reloadViews')}</button></p>}
        <button type="submit" className={styles.clipButton} disabled={!viewName.trim() || data.savingPreferences}>{w(data.savingPreferences ? 'saving' : 'savePin')}</button></form>
        : dialog === 'taxonomy' ? <TaxonomyEditor taxonomy={taxonomy} onSaved={(type) => { onTaxonomyChanged(); if (type) setType(type); }}
          onPin={(type) => data.savePreferences([{ op: 'pinType', type }])} />
          : <><input className={styles.catalogueSearch} aria-label={w('searchCatalogue')} autoFocus value={catalogueQuery} onChange={(event) => setCatalogueQuery(event.target.value)} placeholder={w('searchCataloguePlaceholder')} />
            <div className={styles.catalogueList}>{dialog === 'types' ? catalogueTypes.map((entry) => <div key={entry.key} className={styles.catalogueRow}><button type="button" onClick={() => setType(entry.key)}><b>{taxonomyIcon(entry.iconKey)} {entry.label}</b><small>{entry.category}</small><SplitCounts bucket={bucketFor(facets?.type, entry.key)} /></button>
              <button type="button" aria-label={`${pinnedTypes.includes(entry.key) ? 'Unpin' : 'Pin'} ${entry.label}`} disabled={!data.preferencesReady || data.savingPreferences} onClick={() => pinType(entry.key, pinnedTypes.includes(entry.key))}>{pinnedTypes.includes(entry.key) ? <X size={15} /> : <Pin size={15} />}</button></div>)
              : catalogueTopology.map((item) => { const pinned = data.preferences.topologyPins.some((pin) => pin.id === item.id && pin.kind === item.kind && Boolean(pin.unassigned) === Boolean(item.unassigned)); return <div key={`${item.kind}:${item.id}:${Boolean(item.unassigned)}`} className={styles.catalogueRow}>
                <button type="button" onClick={() => changeTopology(item.kind, item.id, item.unassigned)}><b>{item.label}</b><small>{w(({ site: 'sites', floor: 'floors', zone: 'zones', camera: 'cameras' })[item.kind])} · {item.parent}</small><SplitCounts bucket={bucketFor(facets?.topology, item.id, item.kind, item.unassigned)} /></button>
                <button type="button" aria-label={`${pinned ? 'Unpin' : 'Pin'} ${item.label}`} disabled={!data.preferencesReady || data.savingPreferences} onClick={() => pinTopology(item.kind, item.id, pinned, item.unassigned)}>{pinned ? <X size={15} /> : <Pin size={15} />}</button></div>; })}
              {(dialog === 'types' ? catalogueTypes : catalogueTopology).length === 0 && <p>{w('noEntries')}</p>}
            </div></>}
    </DialogContent></Dialog>
    <Dialog open={snapshotOpen} onOpenChange={setSnapshotOpen}><DialogContent className="max-w-5xl" onCloseAutoFocus={(event) => { if (snapshotTrigger.current?.isConnected) { event.preventDefault(); snapshotTrigger.current.focus(); } }}><DialogHeader><DialogTitle>{w('snapshotTitle')}</DialogTitle><DialogDescription>{w('snapshotHelp')}</DialogDescription></DialogHeader>
      {snapshotFailed ? <div role="alert" className="flex h-64 flex-col items-center justify-center gap-3"><p>{w('mediaUnavailable')}</p><button type="button" onClick={() => { setSnapshotFailed(false); setSnapshotLoading(true); setMediaRetry((value) => value + 1); }}>{w('retry')}</button></div>
        : <>{snapshotLoading && <p role="status">{w('loadingSnapshot')}</p>}{/* eslint-disable-next-line @next/next/no-img-element */}<img src={`${evidence.imageUrl}${mediaRetry ? `?retry=${mediaRetry}` : ''}`} alt={w('snapshotFullAlt')} className="max-h-[75vh] w-full object-contain" onLoad={() => setSnapshotLoading(false)} onError={() => { setSnapshotFailed(true); setSnapshotLoading(false); }} /></>}
    </DialogContent></Dialog>
    {floatingRow && canLive && liveOwner === data.owner && <FloatingLive key={`${data.owner}:${floatingRow.cameraId}`} row={floatingRow}
      onClose={() => setLiveRow(null)} canTriage={canTriage} triage={triageIncident} pending={Boolean(data.mutation)} error={data.mutationError} />}
  </div>;
}

function IncidentDeliveries({ owner, incidentId, eventId, revision }: { owner: string; incidentId?: string; eventId: string; revision: number }) {
  const w = useTranslations('alertsWorkspace');
  const scope = useAuthenticatedScope();
  const [result, setResult] = useState<{ key: string; rows: DeliveryProof[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const url = incidentId ? `/web-api/alerts/incidents/${encodeURIComponent(incidentId)}/deliveries` : `/web-api/alerts/${encodeURIComponent(eventId)}/deliveries`;
  const requestKey = JSON.stringify([scope, owner, url, revision, retry]);
  useEffect(() => {
    if (!scope || !owner) return; const controller = new AbortController();
    void authenticatedFetch(scope, url, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => { if (!response.ok) throw new Error('Delivery read failed'); return response.json() as Promise<{ data?: DeliveryProof[] }>; })
      .then((value) => { if (!controller.signal.aborted) { if (!Array.isArray(value.data)) throw new Error('Invalid delivery response'); setResult({ key: requestKey, rows: value.data }); } })
      .catch(() => { if (!controller.signal.aborted) setFailed(requestKey); });
    return () => controller.abort();
  }, [scope, owner, url, requestKey]);
  const rows = result?.key === requestKey ? result.rows : null;
  return <details className={styles.inspectorCard}><summary>{w('delivery')}</summary><div className={styles.deliveryContent}>{failed === requestKey ? <p role="alert">{w('deliveryUnavailable')} <button type="button" onClick={() => setRetry((value) => value + 1)}>{w('retry')}</button></p>
    : !rows ? <p>{w('loadingDelivery')}</p> : rows.length ? rows.map((row, index) => <p key={row.id || index}>{customerRecipientLabel(row)} · {formatCustomerDeliveryTruth(row)}</p>) : <p>{w('noDeliveries')} <button type="button" onClick={() => setRetry((value) => value + 1)}>{w('retry')}</button></p>}</div></details>;
}

function IncidentLinks({ row, eventRow, filters, detail }: { row: WorkspaceAlert; eventRow: WorkspaceAlert; filters: WorkspaceFilters; detail: IncidentDetail | null }) {
  const w = useTranslations('alertsWorkspace');
  const base = new URLSearchParams(workspaceSearch(filters));
  base.delete('alertId'); base.set('cameraId', row.cameraId);
  if (row.siteId) base.set('siteId', row.siteId);
  const recording = alertRecordingSearch(eventRow, detail);
  const rule = extractAiRuleAlertExportFields(row.payload);
  const drawing = new URLSearchParams(base);
  if (rule.aiRuleId) drawing.set('ruleId', rule.aiRuleId);
  return <nav aria-label={w('relatedViews')} className={styles.pivotChips}>
    <Link href={`/live?${base}`} className={styles.textButton}>{w('openLive')}</Link>
    <Link href={`/recordings?${recording}`} className={styles.textButton}>{w('findRecording')}</Link>
    {rule.aiRuleId && <Link href={`/admin/tools/drawing?${drawing}`} className={styles.textButton}>{row.presentation?.ruleName || row.ruleName || w('viewRule')}</Link>}
  </nav>;
}

function TaxonomyEditor({ taxonomy, onSaved, onPin }: { taxonomy: Taxonomy[]; onSaved: (type?: string) => void; onPin: (type: string) => Promise<boolean> }) {
  const w = useTranslations('alertsWorkspace');
  const a = useTranslations('alerts');
  const d = useTranslations('dashboard');
  const scope = useAuthenticatedScope();
  const [key, setKey] = useState(taxonomy[0]?.key ?? '');
  const [creating, setCreating] = useState(taxonomy.length === 0);
  const [newKey, setNewKey] = useState(''); const [name, setName] = useState('');
  const [category, setCategory] = useState('operational'); const [severity, setSeverity] = useState('medium');
  const [icon, setIcon] = useState(''); const [shortName, setShortName] = useState('');
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const pendingCreation = useRef<string | null>(null);
  useEffect(() => { if (creating) return; const selected = taxonomy.find((entry) => entry.key === key); setIcon(selected?.iconKey ?? ''); setShortName(selected?.shortName ?? ''); }, [key, taxonomy, creating]);
  const readTypes = async () => {
    const response = await authenticatedFetch(scope, '/web-api/alert-types', { cache: 'no-store' });
    if (!response.ok) throw new Error(w('typeReadFailed'));
    const payload = await response.json() as AlertTypeDefinition[] | { data?: AlertTypeDefinition[] };
    return Array.isArray(payload) ? payload : payload.data ?? [];
  };
  const save = async () => {
    if (!scope || busy || !creating && !key) return; setBusy(true); setMessage('');
    try {
      if (creating) {
        const typeKey = newKey.trim().toLowerCase();
        if (!typeKey || !name.trim()) throw new Error(w('typeValidation'));
        const command = { key: typeKey, label: name.trim(), category, defaultSeverity: severity, enabled: true,
          ...(icon ? { iconKey: icon } : {}), ...(shortName.trim() ? { shortName: shortName.trim() } : {}), notifications: { notifyOnSeverities: [] } };
        const fingerprint = JSON.stringify(command);
        let existing = (await readTypes()).find((entry) => entry.key === typeKey);
        const matchesCommand = (entry: AlertTypeDefinition) => Boolean(entry.id) && entry.label === command.label && entry.category === command.category
          && entry.defaultSeverity === command.defaultSeverity && entry.enabled === command.enabled && entry.iconKey === command.iconKey
          && entry.shortName === command.shortName && entry.notifications?.notifyOnSeverities?.length === 0;
        if (existing) {
          if (pendingCreation.current !== fingerprint || !matchesCommand(existing)) throw new Error(w('typeExists'));
        } else {
          pendingCreation.current = fingerprint;
          const response = await authenticatedFetch(scope, '/web-api/alert-types', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
          if (!response.ok) throw new Error(w('typeSaveFailed', { status: response.status }));
          existing = (await readTypes()).find((entry) => entry.key === typeKey);
          if (!existing?.id || !matchesCommand(existing)) throw new Error(w('typeSaveFailed', { status: '—' }));
        }
        if (!await onPin(typeKey)) { setMessage(w('viewSaveFailed')); return; }
        pendingCreation.current = null; onSaved(typeKey); setMessage(w('saved')); return;
      }
      let id = taxonomy.find((entry) => entry.key === key)?.id;
      if (!id) {
        id = (await readTypes()).find((entry) => entry.key === key)?.id;
      }
      if (!id) throw new Error(w('saveTypeFirst'));
      const response = await authenticatedFetch(scope, `/web-api/alert-types/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(icon ? { iconKey: icon } : {}), ...(shortName.trim() ? { shortName: shortName.trim() } : {}) }) });
      if (!response.ok) throw new Error(w('iconSaveFailed', { status: response.status }));
      onSaved(); setMessage(w('saved'));
    } catch (error) { setMessage(error instanceof Error ? error.message : w('iconSaveFailed', { status: '—' })); }
    finally { setBusy(false); }
  };
  return <form className={styles.dialogForm} onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div className={styles.segmented}><button type="button" className={cn(!creating && styles.active)} onClick={() => { setCreating(false); setMessage(''); }}>{w('taxonomyTitle')}</button>
      <button type="button" className={cn(creating && styles.active)} onClick={() => { setCreating(true); setIcon('alert'); setShortName(''); setMessage(''); }}>{w('defineRule')}</button></div>
    {creating ? <><label htmlFor="taxonomy-key">{w('typeKey')}</label><input id="taxonomy-key" maxLength={64} pattern="[a-zA-Z0-9_\-:.]+" required value={newKey} onChange={(event) => setNewKey(event.target.value)} />
      <label htmlFor="taxonomy-name">{w('typeName')}</label><input id="taxonomy-name" required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
      <label htmlFor="taxonomy-category">{w('typeCategory')}</label><select id="taxonomy-category" value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="operational">{d('common.categoryOperational')}</option><option value="suspicious">{d('common.categorySuspicious')}</option></select>
      <label htmlFor="taxonomy-severity">{w('severityLabel')}</label><select id="taxonomy-severity" value={severity} onChange={(event) => setSeverity(event.target.value)}>{SEVERITIES.map((value) => <option key={value} value={value}>{a(`severity.${value}`)}</option>)}</select>
    </> : <><label htmlFor="taxonomy-type">{w('alertType')}</label><select id="taxonomy-type" value={key} onChange={(event) => setKey(event.target.value)}>{taxonomy.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}</select></>}
    <label htmlFor="taxonomy-icon">{w('icon')}</label><select id="taxonomy-icon" value={icon} onChange={(event) => setIcon(event.target.value)}><option value="">{w('keepIcon')}</option>{icon && !TAXONOMY_ICONS[icon] && <option value={icon}>◈ {icon}</option>}{Object.entries(TAXONOMY_ICONS).map(([id, glyph]) => <option key={id} value={id}>{glyph} {id}</option>)}</select>
    <label htmlFor="taxonomy-short-name">{w('shortName')}</label><input id="taxonomy-short-name" maxLength={32} required={!creating && Boolean(taxonomy.find((entry) => entry.key === key)?.shortName)} value={shortName} onChange={(event) => setShortName(event.target.value)} />
    <button type="submit" className={styles.clipButton} disabled={busy || !creating && !key}>{w(busy ? 'saving' : creating ? 'saveTypePin' : 'saveIcon')}</button>{message && <p role="status">{message}</p>}</form>;
}

function FloatingLive({ row, onClose, canTriage, triage, pending, error: mutationError }: {
  row: WorkspaceAlert; onClose: () => void; canTriage: boolean; triage: WorkspaceData['triage']; pending: boolean; error: string | null;
}) {
  const w = useTranslations('alertsWorkspace');
  const a = useTranslations('alerts');
  const { access } = useEffectiveAccess(); const scope = useAuthenticatedScope();
  const { cameras, loading, error } = useCameras({ useGlobalSiteFilter: false, siteId: row.siteId });
  const [minimized, setMinimized] = useState(false); const [ptzOpen, setPtzOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const camera = cameras.find((item) => item.id === row.cameraId) ?? cameras.find((item) => item.cameraId === row.cameraId);
  const capability = camera as typeof camera & { ptzSupported?: boolean; capabilities?: { ptz?: boolean } };
  const ptzAvailable = hasAccess(access, LIVE_PTZ_ACCESS) && (capability?.ptzSupported === true || capability?.capabilities?.ptz === true);
  useEffect(() => { setMinimized(false); setPtzOpen(false); }, [row.cameraId]);
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);
  return <div ref={panel} className={styles.floatingLive} style={position ? { left: position.left, top: position.top, right: 'auto', bottom: 'auto' } : undefined} role="region" aria-label={w('floatingLive')}>
    <header className={styles.floatingHeader} onPointerDown={(event) => {
      if ((event.target as HTMLElement).closest('button')) return; const rect = panel.current!.getBoundingClientRect();
      drag.current = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }; event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={(event) => { if (!drag.current) return; const start = drag.current; const width = panel.current?.offsetWidth ?? 440;
      setPosition({ left: Math.max(0, Math.min(window.innerWidth - width, start.left + event.clientX - start.x)), top: Math.max(0, Math.min(window.innerHeight - 44, start.top + event.clientY - start.y)) });
    }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <span><i />{row.cameraName || a('fallback.camera')} · {a('live.badge')}</span><div><button type="button" aria-label={w(minimized ? 'expandLive' : 'minimizeLive')} onClick={() => setMinimized(!minimized)}>{minimized ? <Maximize2 size={12} /> : <Minus size={12} />}</button>
        <button type="button" aria-label={w('closeLive')} onClick={onClose}>Esc <X size={12} /></button></div>
    </header>
    {!minimized && <><div className={styles.floatingViewport}>{loading ? <p>{w('loadingCamera')}</p> : error || !camera ? <p role="alert">{w('cameraUnavailable')}</p>
      : <SdPlaybackSurface key={`${scope}:${camera.id}`} camera={camera} fallbackSurface="fullscreen" fallbackPriority="focused" demandActive showStatusOverlay className="relative aspect-video w-full" />}</div>
      <footer><span>{row.zoneName || w('unassigned', { kind: a('filters.zone') })}</span><button type="button" disabled title={w('aiUnavailable')}>{w('aiUnavailable')}</button>{ptzAvailable && <button type="button" onClick={() => setPtzOpen(!ptzOpen)} aria-expanded={ptzOpen}>{w('ptz')}</button>}
        <Link href={`/live?cameraId=${encodeURIComponent(row.cameraId)}${row.siteId ? `&siteId=${encodeURIComponent(row.siteId)}` : ''}`}>{w('openLiveWall')}</Link></footer>
      {ptzOpen && ptzAvailable && camera?.agentId && <PTZPad agentId={camera.agentId} cameraId={camera.cameraId || camera.id} className="mx-auto grid max-w-48 grid-cols-3 gap-1 p-2 text-xs" />}
      <footer aria-label={w('floatingActions')}><span title={row.incidentId}>{w('linkedIncident', { id: row.incidentId || w('unavailable') })}</span><div className="flex gap-2">
        <button type="button" disabled={!canTriage || !row.incidentId || pending || row.triageStatus === 'acknowledged' || row.triageStatus === 'resolved'} onClick={() => void triage(row, 'acknowledged')}>{w('ackAlert')}</button>
        <button type="button" disabled={!canTriage || !row.incidentId || pending || row.triageStatus === 'resolved'} onClick={() => void triage(row, 'resolved')}>{w(pending ? 'saving' : 'resolve')}</button>
      </div></footer>
      {mutationError && <p role="alert" className="px-3 pb-3 text-xs text-rose-300">{mutationError}</p>}
    </>}
  </div>;
}

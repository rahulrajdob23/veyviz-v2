'use client';

import React, { useState } from 'react';
// no next/image needed
import {
  Users,
  Clock,
  Activity,
  ShieldAlert,
  Download,
  Printer,
  Loader,
  TrendingUp,
  BarChart3,
  AlertTriangle,
  MapPin,
  Camera,
  Zap,
  Building2,
  ArrowUpDown,
  Target,
  Trophy,
  Wifi,
  WifiOff,
  CheckCircle2,
} from 'lucide-react';
import { BRAND_ASSETS, brandAssetUrl } from '@/lib/brand-assets';

/* ────────────────────────────────────────────────────────────── */
/*  Data types                                                    */
/* ────────────────────────────────────────────────────────────── */

export type ReportData = {
  meta: {
    reportId: string;
    siteName: string;
    siteLocation?: string;
    preparedFor?: string;
    generatedAt: string;
    dateFrom?: string;
    dateTo?: string;
    classification: string;
    window: string;
  };
  summary: {
    status?: string;
    text?: string;
  };
  kpis: {
    totalOccupancy?: number;
    peakOccupancy?: number;
    peakTime?: string;
    avgDwellTime?: string;
    cameraHealth?: number;
    cameraTotal?: number;
    cameraOffline?: number;
    floorsMonitored?: number;
    activeZones?: number;
    totalEntries?: number;
  };
  demographics: {
    male?: number;
    female?: number;
    distribution: Array<{ age: string; pct: number }>;
  };
  timeAnalysis: {
    hourly: Array<{ time: string; count: number }>;
    segments: Array<{ label: string; avgOccupancy: number; trend: string }>;
  };
  floorPerformance: Array<{
    floor: string;
    totalCount: number;
    peakCount: number;
    peakPeriod: string;
    segments: { morning: number; afternoon: number; evening: number };
    topZone?: string;
    lowZone?: string;
    alertCount?: number;
    camerasOnline?: number;
    camerasTotal?: number;
  }>;
  alerts: {
    total: number;
    byCategory: Array<{ category: string; count: number }>;
    byType: Array<{ type: string; count: number }>;
    byZone: Array<{ zone: string; floor?: string; count: number }>;
    byFloor?: Array<{ floor: string; count: number }>;
  };
  analytics: {
    footfall: {
      totalIn: number;
      totalOut: number;
      netTally: number;
      peakHour?: string;
      entries: Array<{
        location: string;
        cameraId: string;
        totalIn: number;
        totalOut: number;
        netTally: number;
        busiestHour?: string;
      }>;
    };
    perimeters: Array<{
      zone: string;
      cameraId: string;
      avgOccupancy: number;
      maxOccupancy: number;
      utilizationPct?: number;
    }>;
    hourlyFootfall: Array<{ hour: string; count: number }>;
    occupancyCurve: Array<{ hour: string; count: number }>;
    anomalies: Array<{
      message: string;
      time: string;
      severity: string;
    }>;
    // New fields
    hotColdZones?: {
      hot: Array<{ name: string; flow: number; peakPeriod?: string; insight: string }>;
      cold: Array<{ name: string; flow: number; peakPeriod?: string; insight: string }>;
    };
    conversionFunnel?: Array<{
      storeName: string;
      captureRate: number;
      fromPassage: string;
      storeEntries: number;
      passageTraffic: number;
    }>;
    leaderboards?: {
      byVolume: Array<{ name: string; entries: number }>;
      byDensity: Array<{ name: string; count: number }>;
      byDwellTime: Array<{ name: string; minutes: number }>;
    };
    offlineCameras?: Array<{
      cameraId: string;
      location: string;
      lastHeartbeat: string;
    }>;
    systemUptimePct?: number;
    avgCaptureRate?: number;
    topConversionStore?: { name: string; rate: number; passage: string };
  };
};

/* ────────────────────────────────────────────────────────────── */
/*  Brand constants                                               */
/* ────────────────────────────────────────────────────────────── */

const B = {
  dark: '#0a0f1e',
  accent: '#00c9a7',
  accentLight: '#e6faf7',
  surface: '#f8fafb',
  border: '#e2e8f0',
  text: '#0f172a',
  muted: '#64748b',
  white: '#ffffff',
  red: '#ef4444',
  redLight: '#fef2f2',
  amber: '#f59e0b',
  amberLight: '#fffbeb',
  blue: '#3b82f6',
  blueLight: '#eff6ff',
  purple: '#8b5cf6',
  purpleLight: '#f5f3ff',
  green: '#22c55e',
  greenLight: '#f0fdf4',
};

/* ────────────────────────────────────────────────────────────── */
/*  Utilities                                                     */
/* ────────────────────────────────────────────────────────────── */

function fmt(v?: number | null, fallback = '—') {
  if (v === undefined || v === null || Number.isNaN(v)) return fallback;
  return v.toLocaleString();
}

function fmtDate(iso?: string) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return iso;
  }
}

function fmtPct(v?: number) {
  if (v === undefined || v === null) return '—';
  return `${v.toFixed(1)}%`;
}

/* ────────────────────────────────────────────────────────────── */
/*  Sub-components                                                */
/* ────────────────────────────────────────────────────────────── */

function SectionHeader({
  number,
  title,
  icon,
  color = B.accent,
}: {
  number: string;
  title: string;
  icon: React.ReactNode;
  color?: string;
}) {
  return (
    <div
      className="flex items-center gap-2 rounded-lg px-3 py-2 mb-3"
      style={{ background: B.dark }}
    >
      <div style={{ color }}>{icon}</div>
      <span className="text-[9px] font-bold uppercase tracking-widest" style={{ color }}>
        {number}
      </span>
      <div style={{ width: 1, height: 12, background: color, opacity: 0.4 }} />
      <span className="text-[11px] font-bold uppercase tracking-wider text-white">{title}</span>
    </div>
  );
}

function SubSection({ id, title }: { id: string; title: string }) {
  return (
    <div className="flex items-center gap-2 mb-2">
      <span
        className="text-[8px] font-bold px-1.5 py-0.5 rounded"
        style={{ background: B.accent, color: B.dark }}
      >
        {id}
      </span>
      <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: B.dark }}>
        {title}
      </span>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  accent,
  bg,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ReactNode;
  accent: string;
  bg: string;
}) {
  return (
    <div className="rounded-xl p-3 border" style={{ borderColor: B.border, background: bg }}>
      <div className="flex items-center justify-between mb-1">
        <div className="text-[8px] uppercase tracking-wider font-semibold" style={{ color: B.muted }}>
          {label}
        </div>
        <div style={{ color: accent }}>{icon}</div>
      </div>
      <div className="text-[18px] font-black leading-tight" style={{ color: accent }}>
        {value}
      </div>
      {sub && (
        <div className="text-[8px] mt-0.5" style={{ color: B.muted }}>
          {sub}
        </div>
      )}
    </div>
  );
}

function TableHeader({ children }: { children: React.ReactNode }) {
  return (
    <thead>
      <tr style={{ background: B.dark }}>
        {React.Children.map(children, (child) => (
          <th
            className="py-1.5 px-2.5 text-[8px] font-bold uppercase tracking-wider text-left"
            style={{ color: B.accent }}
          >
            {child}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function TableRow({
  children,
  idx,
}: {
  children: React.ReactNode;
  idx: number;
}) {
  return (
    <tr style={{ background: idx % 2 === 0 ? B.white : B.surface }}>
      {children}
    </tr>
  );
}

function TD({
  children,
  right,
  color,
  bold,
}: {
  children: React.ReactNode;
  right?: boolean;
  color?: string;
  bold?: boolean;
}) {
  return (
    <td
      className={`py-1.5 px-2.5 text-[9px] ${right ? 'text-right' : ''} ${bold ? 'font-bold' : ''}`}
      style={{ color: color ?? B.text }}
    >
      {children}
    </td>
  );
}

function Divider() {
  return <div className="my-4" style={{ borderTop: `1px solid ${B.border}` }} />;
}

function Badge({
  children,
  color,
  bg,
}: {
  children: React.ReactNode;
  color: string;
  bg: string;
}) {
  return (
    <span
      className="text-[7px] font-bold px-1.5 py-0.5 rounded-full uppercase"
      style={{ color, background: bg }}
    >
      {children}
    </span>
  );
}

function HotnessTag({ hot }: { hot: boolean }) {
  return (
    <Badge color={hot ? B.red : B.blue} bg={hot ? B.redLight : B.blueLight}>
      {hot ? '🔥 HOT' : '❄ COLD'}
    </Badge>
  );
}

/* ────────────────────────────────────────────────────────────── */
/*  Inline bar chart for dwell/volume                            */
/* ────────────────────────────────────────────────────────────── */

function MiniBar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex-1 h-1.5 rounded-full" style={{ background: `${color}22` }}>
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: color }}
        />
      </div>
      <span className="text-[8px] font-mono w-8 text-right" style={{ color }}>
        {value}
      </span>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────── */
/*  Main report component                                         */
/* ────────────────────────────────────────────────────────────── */

export default function ReportTemplate({ data }: { data: ReportData }) {
  const [isGenerating, setIsGenerating] = useState(false);
  const reportLogoSrc = brandAssetUrl(BRAND_ASSETS.logos.report);

  const handleDownloadPdf = async () => {
    setIsGenerating(true);
    const html2pdf = (await import('html2pdf.js')).default;
    const element = document.getElementById('veyviz-report-root');
    const opt = {
      margin: 0,
      filename: `Veyviz_Analytics_Report_${data.meta.reportId}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
    };
    await html2pdf().set(opt).from(element).save();
    setIsGenerating(false);
  };

  const analytics = data.analytics ?? {
    footfall: { totalIn: 0, totalOut: 0, netTally: 0, entries: [] },
    perimeters: [],
    hourlyFootfall: [],
    occupancyCurve: [],
    anomalies: [],
  };

  const hotZones = analytics.hotColdZones?.hot ?? [];
  const coldZones = analytics.hotColdZones?.cold ?? [];
  const conversionFunnel = analytics.conversionFunnel ?? [];
  const leaderboards = analytics.leaderboards ?? { byVolume: [], byDensity: [], byDwellTime: [] };
  const offlineCameras = analytics.offlineCameras ?? [];
  const systemUptime = analytics.systemUptimePct ?? data.kpis.cameraHealth ?? 0;
  const totalAlerts = data.alerts.total ?? 0;
  const alertsByFloor = data.alerts.byFloor ?? [];
  const alertsByZone = data.alerts.byZone ?? [];

  const dateFrom = data.meta.dateFrom ?? data.meta.generatedAt;
  const dateTo = data.meta.generatedAt;

  // Infrastructure derived
  const camerasOnline = (data.kpis.cameraTotal ?? 0) - (data.kpis.cameraOffline ?? 0);
  const camerasTotal = data.kpis.cameraTotal ?? 0;
  const floorsMonitored = data.kpis.floorsMonitored ?? data.floorPerformance.length;
  const activeZones = data.kpis.activeZones ?? analytics.perimeters.length + analytics.footfall.entries.length;

  // Volume leaderboard max for bar charts
  const volMax = leaderboards.byVolume[0]?.entries ?? 1;
  const dnsMax = leaderboards.byDensity[0]?.count ?? 1;
  const dwlMax = leaderboards.byDwellTime[0]?.minutes ?? 1;

  return (
    <div className="bg-slate-200 min-h-screen p-6 flex flex-col items-center gap-6 print:p-0 print:bg-white print:block">
      {/* Action buttons */}
      <div className="fixed top-5 right-5 flex gap-3 z-50 print:hidden">
        <button
          onClick={() => window.print()}
          className="bg-white text-slate-700 hover:bg-slate-50 shadow-lg px-4 py-2 rounded-full text-sm font-semibold flex items-center gap-2 border border-slate-200"
        >
          <Printer size={15} /> Print
        </button>
        <button
          onClick={handleDownloadPdf}
          disabled={isGenerating}
          className="text-white shadow-lg px-4 py-2 rounded-full text-sm font-semibold flex items-center gap-2 disabled:opacity-70"
          style={{ background: `linear-gradient(135deg, ${B.dark}, ${B.accentLight.replace('e6', '0e').replace('fa', '9b').replace('f7', '83')})` }}
        >
          {isGenerating ? <Loader size={15} className="animate-spin" /> : <Download size={15} />}
          {isGenerating ? 'Generating…' : 'Download PDF'}
        </button>
      </div>

      {/* ══════════════════════ A4 PAGE ══════════════════════ */}
      <div id="veyviz-report-root">
        <div
          className="bg-white shadow-2xl print:shadow-none"
          style={{ width: '210mm', minHeight: '297mm', padding: '28pt 36pt 24pt', boxSizing: 'border-box', fontFamily: 'system-ui, -apple-system, sans-serif' }}
        >

          {/* ── HEADER ── */}
          <div className="mb-5" id="report-header">
            <div
              className="flex justify-between items-start p-4 rounded-xl"
              style={{ background: B.dark }}
            >
              {/* Left: branding */}
              <div className="flex items-center gap-3">
                <div
                  className="rounded-lg flex items-center justify-center overflow-hidden"
                  style={{ width: 44, height: 44, background: B.accentLight }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={reportLogoSrc} alt="Veyviz" width={34} height={34} className="object-contain" />
                </div>
                <div>
                  <div className="text-[8px] font-semibold uppercase tracking-[0.25em]" style={{ color: B.accent }}>
                    VEYVIZ INTELLIGENCE REPORT
                  </div>
                  <div className="text-[15px] font-black text-white leading-tight">
                    Automated Video Analytics &amp; Security Summary
                  </div>
                  <div className="text-[9px] mt-0.5" style={{ color: '#94a3b8' }}>
                    Reporting date {fmtDate(dateFrom)} to {fmtDate(dateTo)}
                  </div>
                </div>
              </div>
              {/* Right: meta */}
              <div className="text-right">
                <div className="text-[8px] uppercase tracking-wider mb-0.5" style={{ color: '#94a3b8' }}>
                  Site Location
                </div>
                <div className="text-[11px] font-bold text-white">
                  {data.meta.siteName}
                </div>
                {data.meta.siteLocation && (
                  <div className="text-[9px]" style={{ color: '#94a3b8' }}>
                    {data.meta.siteLocation}
                  </div>
                )}
                <div className="mt-1.5 text-[8px] uppercase tracking-wider" style={{ color: '#94a3b8' }}>
                  Prepared For
                </div>
                <div className="text-[10px] font-semibold" style={{ color: B.accent }}>
                  {data.meta.preparedFor ?? 'Mall Stakeholders'}
                </div>
              </div>
            </div>
            {/* Classification bar */}
            <div className="flex justify-between items-center mt-1.5 px-1">
              <span className="text-[7px] uppercase tracking-widest" style={{ color: B.muted }}>
                {data.meta.classification}
              </span>
              <span className="text-[7px] font-mono" style={{ color: B.muted }}>
                ID: {data.meta.reportId}
              </span>
            </div>

            {/* Provided By / Site Location / Prepared For */}
            <div
              className="grid grid-cols-3 gap-4 mt-3 pt-3 text-[8px]"
              style={{ borderTop: `1px solid ${B.border}` }}
            >
              <div>
                <div className="font-bold uppercase tracking-wider mb-1" style={{ color: B.dark }}>Provided By:</div>
                <div style={{ color: B.muted }} className="leading-relaxed">
                  Quadbridge Pvt. Ltd.<br />
                  123 Tech Park, Phase 2<br />
                  Kochi, Kerala, India<br />
                  support@veyviz.com
                </div>
              </div>
              <div>
                <div className="font-bold uppercase tracking-wider mb-1" style={{ color: B.dark }}>Site Location:</div>
                <div style={{ color: B.muted }} className="leading-relaxed">
                  {data.meta.siteName}<br />
                  {data.meta.siteLocation ?? '—'}
                </div>
              </div>
              <div>
                <div className="font-bold uppercase tracking-wider mb-1" style={{ color: B.dark }}>Prepared For:</div>
                <div style={{ color: B.muted }} className="leading-relaxed">
                  {data.meta.preparedFor ?? 'Mall Stakeholders'}<br />
                  Attn: Regional Director / Facility Management Team
                </div>
              </div>
            </div>
          </div>

          {/* ════════════════════════════════════════════════════ */}
          {/* SECTION 1 – EXECUTIVE SUMMARY                       */}
          {/* ════════════════════════════════════════════════════ */}
          <SectionHeader number="1" title="Executive Summary" icon={<Building2 size={12} />} color={B.accent} />

          <SubSection id="1.1" title="Infrastructure Health" />

          <div className="grid grid-cols-4 gap-2.5 mb-4">
            <KpiCard
              label="Floors Monitored"
              value={fmt(floorsMonitored)}
              sub="Active floor agents"
              icon={<Building2 size={13} />}
              accent={B.blue}
              bg={B.blueLight}
            />
            <KpiCard
              label="Cameras Online"
              value={`${fmt(camerasOnline)} / ${fmt(camerasTotal)}`}
              sub={`${offlineCameras.length > 0 ? `${offlineCameras.length} offline` : 'All healthy'}`}
              icon={<Camera size={13} />}
              accent={camerasOnline === camerasTotal ? B.green : B.amber}
              bg={camerasOnline === camerasTotal ? B.greenLight : B.amberLight}
            />
            <KpiCard
              label="Active Zones & Stores"
              value={fmt(activeZones)}
              sub="Perimeters + footfall points"
              icon={<MapPin size={13} />}
              accent={B.purple}
              bg={B.purpleLight}
            />
            <KpiCard
              label="System Uptime"
              value={fmtPct(systemUptime)}
              sub="Camera heartbeat health"
              icon={systemUptime >= 95
                ? <CheckCircle2 size={13} />
                : <Wifi size={13} />
              }
              accent={systemUptime >= 95 ? B.green : B.amber}
              bg={systemUptime >= 95 ? B.greenLight : B.amberLight}
            />
          </div>

          {/* Executive narrative */}
          {data.summary.text && (
            <div
              className="rounded-lg px-3 py-2 mb-4 text-[9px] leading-relaxed"
              style={{ background: B.accentLight, borderLeft: `3px solid ${B.accent}`, color: B.dark }}
            >
              {data.summary.text}
            </div>
          )}

          <Divider />

          {/* ════════════════════════════════════════════════════ */}
          {/* SECTION 2 – OPERATIONS & UTILIZATION                */}
          {/* ════════════════════════════════════════════════════ */}
          <SectionHeader number="2" title="Operations & Utilization Report" icon={<BarChart3 size={12} />} color={B.blue} />

          {/* 2.1 Global KPI Overview */}
          <SubSection id="2.1" title="Global KPI Overview (Flow & Occupancy)" />
          <div className="grid grid-cols-4 gap-2.5 mb-4">
            <KpiCard
              label="Total Facility Entries"
              value={fmt(data.kpis.totalEntries ?? analytics.footfall.totalIn)}
              sub="Visitors through main entries"
              icon={<Users size={13} />}
              accent={B.accent}
              bg={B.accentLight}
            />
            <KpiCard
              label="Peak Hourly Flow"
              value={analytics.footfall.peakHour ?? '—'}
              sub={`${fmt(data.kpis.peakOccupancy)} people`}
              icon={<TrendingUp size={13} />}
              accent={B.red}
              bg={B.redLight}
            />
            <KpiCard
              label="Avg True Occupancy"
              value={fmt(data.kpis.totalOccupancy)}
              sub="Concurrent visitors"
              icon={<Activity size={13} />}
              accent={B.blue}
              bg={B.blueLight}
            />
            <KpiCard
              label="Avg Facility Dwell Time"
              value={data.kpis.avgDwellTime ?? '—'}
              sub="Per visitor"
              icon={<Clock size={13} />}
              accent={B.purple}
              bg={B.purpleLight}
            />
          </div>

          {/* 2.2 Hot & Cold Zones */}
          <SubSection id="2.2" title="Area Exploration & Hot/Cold Zones" />
          {(hotZones.length > 0 || coldZones.length > 0) ? (
            <div className="rounded-lg overflow-hidden border mb-4" style={{ borderColor: B.border }}>
              <table className="w-full text-[9px]">
                <TableHeader>
                  <span>Zone Name</span>
                  <span>Type</span>
                  <span>Traffic Flow</span>
                  <span>Peak Period</span>
                  <span>Insight / Recommendation</span>
                </TableHeader>
                <tbody>
                  {[...hotZones.map(z => ({ ...z, hot: true })), ...coldZones.map(z => ({ ...z, hot: false }))].map((z, i) => (
                    <TableRow key={i} idx={i}>
                      <TD bold>{z.name}</TD>
                      <td className="py-1.5 px-2.5">
                        <HotnessTag hot={z.hot} />
                      </td>
                      <TD color={z.hot ? B.red : B.blue}>{fmt(z.flow)} flow</TD>
                      <TD color={B.muted}>{z.peakPeriod ?? '—'}</TD>
                      <TD color={B.muted}>{z.insight}</TD>
                    </TableRow>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-lg px-3 py-2 mb-4 text-[9px]" style={{ background: B.surface, color: B.muted }}>
              Zone flow data not yet available — ensure perimeter events are being captured.
            </div>
          )}

          {/* 2.3 Store Capture Rate & Funnel Analysis */}
          <SubSection id="2.3" title="Store Capture Rate & Funnel Analysis" />
          {conversionFunnel.length > 0 ? (
            <div className="mb-4">
              {analytics.topConversionStore && (
                <div
                  className="flex items-center gap-2 rounded-lg px-3 py-2 mb-2 text-[9px]"
                  style={{ background: B.accentLight, borderLeft: `3px solid ${B.accent}` }}
                >
                  <Target size={11} style={{ color: B.accent }} />
                  <span style={{ color: B.dark }}>
                    <b>Highest Capture Rate Store:</b> {analytics.topConversionStore.name} with{' '}
                    <b style={{ color: B.accent }}>{fmtPct(analytics.topConversionStore.rate)}</b> Capture Rate from{' '}
                    {analytics.topConversionStore.passage}
                  </span>
                </div>
              )}
              {analytics.avgCaptureRate !== undefined && (
                <div
                  className="flex items-center gap-2 rounded-lg px-3 py-1.5 mb-2 text-[9px]"
                  style={{ background: B.blueLight, borderLeft: `3px solid ${B.blue}` }}
                >
                  <ArrowUpDown size={11} style={{ color: B.blue }} />
                  <span style={{ color: B.dark }}>
                    <b>Average Store Capture Rate:</b>{' '}
                    <b style={{ color: B.blue }}>{fmtPct(analytics.avgCaptureRate)}</b>
                  </span>
                </div>
              )}
              <div className="rounded-lg overflow-hidden border" style={{ borderColor: B.border }}>
                <table className="w-full text-[9px]">
                  <TableHeader>
                    <span>Store Name</span>
                    <span>Passage</span>
                    <span>Store Entries</span>
                    <span>Passage Traffic</span>
                    <span>Capture Rate</span>
                  </TableHeader>
                  <tbody>
                    {conversionFunnel.map((c, i) => (
                      <TableRow key={i} idx={i}>
                        <TD bold>{c.storeName}</TD>
                        <TD color={B.muted}>{c.fromPassage}</TD>
                        <TD color={B.accent}>{fmt(c.storeEntries)}</TD>
                        <TD color={B.blue}>{fmt(c.passageTraffic)}</TD>
                        <td className="py-1.5 px-2.5 text-right">
                          <span
                            className="font-bold text-[9px] px-1.5 py-0.5 rounded"
                            style={{
                              background: c.captureRate > 20 ? B.accentLight : c.captureRate > 10 ? B.amberLight : B.redLight,
                              color: c.captureRate > 20 ? B.accent : c.captureRate > 10 ? B.amber : B.red,
                            }}
                          >
                            {fmtPct(c.captureRate)}
                          </span>
                        </td>
                      </TableRow>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-lg px-3 py-2 mb-4 text-[9px]" style={{ background: B.surface, color: B.muted }}>
              Capture Rate data requires both passage (footfall) and store (perimeter) entries to be tracked.
            </div>
          )}

          {/* 2.4 Performance Leaderboards */}
          <SubSection id="2.4" title="Performance Leaderboards" />
          <div className="grid grid-cols-3 gap-3 mb-2">
            {/* Volume */}
            <div className="rounded-lg border p-2.5" style={{ borderColor: B.border }}>
              <div className="flex items-center gap-1.5 mb-2">
                <Trophy size={10} style={{ color: B.accent }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: B.dark }}>
                  Top by Volume
                </span>
              </div>
              {leaderboards.byVolume.length > 0 ? (
                <div className="space-y-1.5">
                  {leaderboards.byVolume.slice(0, 5).map((item, i) => (
                    <div key={i}>
                      <div className="flex justify-between text-[8px] mb-0.5">
                        <span style={{ color: B.text }}>{i + 1}. {item.name}</span>
                      </div>
                      <MiniBar value={item.entries} max={volMax} color={B.accent} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[8px]" style={{ color: B.muted }}>No data</div>
              )}
            </div>

            {/* Density */}
            <div className="rounded-lg border p-2.5" style={{ borderColor: B.border }}>
              <div className="flex items-center gap-1.5 mb-2">
                <Zap size={10} style={{ color: B.amber }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: B.dark }}>
                  Most Crowded (Density)
                </span>
              </div>
              {leaderboards.byDensity.length > 0 ? (
                <div className="space-y-1.5">
                  {leaderboards.byDensity.slice(0, 5).map((item, i) => (
                    <div key={i}>
                      <div className="flex justify-between text-[8px] mb-0.5">
                        <span style={{ color: B.text }}>{i + 1}. {item.name}</span>
                      </div>
                      <MiniBar value={item.count} max={dnsMax} color={B.amber} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[8px]" style={{ color: B.muted }}>No data</div>
              )}
            </div>

            {/* Dwell */}
            <div className="rounded-lg border p-2.5" style={{ borderColor: B.border }}>
              <div className="flex items-center gap-1.5 mb-2">
                <Clock size={10} style={{ color: B.purple }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: B.dark }}>
                  Highest Dwell Time
                </span>
              </div>
              {leaderboards.byDwellTime.length > 0 ? (
                <div className="space-y-1.5">
                  {leaderboards.byDwellTime.slice(0, 5).map((item, i) => (
                    <div key={i}>
                      <div className="flex justify-between text-[8px] mb-0.5">
                        <span style={{ color: B.text }}>{i + 1}. {item.name}</span>
                      </div>
                      <MiniBar value={item.minutes} max={dwlMax} color={B.purple} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[8px]" style={{ color: B.muted }}>No data</div>
              )}
            </div>
          </div>

          <Divider />

          {/* ════════════════════════════════════════════════════ */}
          {/* SECTION 3 – SECURITY & OPERATIONAL HEALTH           */}
          {/* ════════════════════════════════════════════════════ */}
          <SectionHeader number="3" title="Security & Alert Health Report" icon={<ShieldAlert size={12} />} color={B.red} />

          {/* 3.1 Alert Summary by Area */}
          <SubSection id="3.1" title="Alert Summary by Area" />
          <div className="mb-3">
            <div
              className="flex items-center gap-2 rounded-lg px-3 py-2 mb-2.5"
              style={{
                background: totalAlerts > 0 ? B.redLight : B.greenLight,
                borderLeft: `3px solid ${totalAlerts > 0 ? B.red : B.green}`,
              }}
            >
              <AlertTriangle size={11} style={{ color: totalAlerts > 0 ? B.red : B.green }} />
              <span className="text-[9px]" style={{ color: B.dark }}>
                <b>Total Alerts:</b>{' '}
                <b style={{ color: totalAlerts > 0 ? B.red : B.green }}>{fmt(totalAlerts)}</b>
                {totalAlerts === 0 && ' — No alerts triggered during this period.'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {/* By Floor */}
              <div className="rounded-lg border overflow-hidden" style={{ borderColor: B.border }}>
                <div className="px-2.5 py-1.5 text-[8px] font-bold uppercase tracking-wider" style={{ background: B.surface, color: B.dark }}>
                  Alert Breakdown by Floor
                </div>
                <table className="w-full text-[9px]">
                  <tbody>
                    {alertsByFloor.length > 0 ? alertsByFloor.map((row, i) => (
                      <TableRow key={i} idx={i}>
                        <TD bold>{row.floor}</TD>
                        <td className="py-1.5 px-2.5 text-right">
                          <Badge color={row.count > 5 ? B.red : B.amber} bg={row.count > 5 ? B.redLight : B.amberLight}>
                            {row.count} alert{row.count !== 1 ? 's' : ''}
                          </Badge>
                        </td>
                      </TableRow>
                    )) : (
                      <tr>
                        <td className="py-2 px-2.5 text-[9px]" style={{ color: B.muted }}>
                          No floor data available
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* By Zone */}
              <div className="rounded-lg border overflow-hidden" style={{ borderColor: B.border }}>
                <div className="px-2.5 py-1.5 text-[8px] font-bold uppercase tracking-wider" style={{ background: B.surface, color: B.dark }}>
                  Alert Breakdown by Zone
                </div>
                <table className="w-full text-[9px]">
                  <tbody>
                    {alertsByZone.length > 0 ? alertsByZone.slice(0, 8).map((row, i) => (
                      <TableRow key={i} idx={i}>
                        <TD bold>{row.zone}</TD>
                        {row.floor && <TD color={B.muted}>{row.floor}</TD>}
                        <td className="py-1.5 px-2.5 text-right">
                          <Badge color={row.count > 3 ? B.red : B.amber} bg={row.count > 3 ? B.redLight : B.amberLight}>
                            {row.count}
                          </Badge>
                        </td>
                      </TableRow>
                    )) : (
                      <tr>
                        <td className="py-2 px-2.5 text-[9px]" style={{ color: B.muted }}>
                          No zone data available
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* 3.2 Edge Infrastructure Health */}
          <SubSection id="3.2" title="Edge Infrastructure Health" />
          <div className="mb-4">
            <div
              className="flex items-center gap-2 rounded-lg px-3 py-2 mb-2.5"
              style={{
                background: systemUptime >= 95 ? B.greenLight : B.amberLight,
                borderLeft: `3px solid ${systemUptime >= 95 ? B.green : B.amber}`,
              }}
            >
              <Wifi size={11} style={{ color: systemUptime >= 95 ? B.green : B.amber }} />
              <span className="text-[9px]" style={{ color: B.dark }}>
                <b>Overall Edge System Uptime:</b>{' '}
                <b style={{ color: systemUptime >= 95 ? B.green : B.amber }}>{fmtPct(systemUptime)}</b>
              </span>
            </div>

            {offlineCameras.length > 0 ? (
              <div className="rounded-lg border overflow-hidden" style={{ borderColor: B.border }}>
                <div
                  className="px-2.5 py-1.5 flex items-center gap-2 text-[8px] font-bold uppercase tracking-wider"
                  style={{ background: B.redLight, color: B.red }}
                >
                  <WifiOff size={10} />
                  Cameras Offline / Connectivity Issues ({offlineCameras.length})
                </div>
                <table className="w-full text-[9px]">
                  <TableHeader>
                    <span>Camera ID / Name</span>
                    <span>Location</span>
                    <span>Last Heartbeat</span>
                    <span>Status</span>
                  </TableHeader>
                  <tbody>
                    {offlineCameras.map((cam, i) => (
                      <TableRow key={i} idx={i}>
                        <TD bold color={B.red}>{cam.cameraId}</TD>
                        <TD color={B.muted}>{cam.location}</TD>
                        <TD color={B.muted}>{cam.lastHeartbeat}</TD>
                        <td className="py-1.5 px-2.5">
                          <Badge color={B.red} bg={B.redLight}>Offline</Badge>
                        </td>
                      </TableRow>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-[9px]"
                style={{ background: B.greenLight, borderLeft: `3px solid ${B.green}` }}
              >
                <CheckCircle2 size={11} style={{ color: B.green }} />
                <span style={{ color: B.dark }}>
                  ✓ All cameras are reporting normally. No connectivity issues detected.
                </span>
              </div>
            )}
          </div>

          {/* ── FOOTER ── */}
          <div id="report-footer" className="mt-auto pt-3 flex justify-between items-end" style={{ borderTop: `1px solid ${B.border}` }}>
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={reportLogoSrc} alt="Veyviz" width={18} height={18} className="opacity-30" />
              <div>
                <div className="text-[7px] uppercase tracking-widest" style={{ color: B.muted }}>
                  Generated automatically by Veyviz Edge Analytics Engine v3.2
                </div>
                <div className="text-[7px]" style={{ color: B.muted }}>
                  Data is anonymized and compliant with local privacy regulations. No PII or face-thumbnails included.
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[7px] font-mono" style={{ color: B.muted }}>
                {data.meta.classification} · {data.meta.reportId}
              </div>
              <div className="text-[7px]" style={{ color: B.muted }}>
                {new Date(data.meta.generatedAt).toLocaleString()}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

'use client';

// recharts is the single largest thing on the Analytics screen and every chart below only draws
// once its history has arrived from the server. Keeping the chart JSX in its own module lets
// app/[locale]/analytics/page.tsx pull it in with next/dynamic, so the numbers, filters and
// leaderboards paint without waiting for the charting library — and so recharts stops being
// server-rendered into the route's server bundle, which nothing ever reads.

import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { EntryFlowTrendPoint } from '@/lib/analytics-entry-flow';
import type { AnalyticsCopy } from '@/i18n/messages/analytics';

export type ConversionPoint = {
  label: string;
  passageFlow: number | null;
  storeEntries: number | null;
  conversionRate: number | null;
};

export type PanelPoint = {
  label: string;
  entries: number | null;
  exits: number | null;
  directReading: number | null;
  peakDirectReading: number | null;
};

export type PatternPoint = { time: string; averageDirectReading: number | null };

type TooltipEntry = {
  name?: string;
  value?: unknown;
  color?: string;
  fill?: string;
  payload?: unknown;
};

type TooltipProps = {
  active?: boolean;
  // Recharts injects these; they stay `unknown` because nothing validates them before we do.
  // Do NOT write `TooltipEntry[] | unknown` here — TypeScript collapses that union straight
  // back to `unknown`, so the named half reads like a guarantee while proving nothing.
  payload?: unknown;
  label?: unknown;
};

const TOOLTIP_CURSOR = { fill: 'hsl(var(--muted))' } as const;

type TooltipSeries = {
  key: string;
  label: string;
  color: string;
  suffix?: string;
};

function ChartTooltip({
  active,
  payload,
  label,
  locale,
  unavailable,
  series,
}: TooltipProps & {
  locale: string;
  unavailable: string;
  series: TooltipSeries[];
}) {
  const entries: TooltipEntry[] = Array.isArray(payload) ? (payload as TooltipEntry[]) : [];
  const labelText = typeof label === 'string' || typeof label === 'number' ? String(label) : '';
  if (!active || !entries.length) return null;
  const row = entries.find((entry) => entry.payload && typeof entry.payload === 'object')
    ?.payload as Record<string, unknown> | undefined;
  return (
    <div className="bg-card border-border z-50 min-w-[150px] rounded-lg border p-3 shadow-xl">
      {labelText ? (
        <p className="text-muted-foreground mb-2 text-sm font-bold">{labelText}</p>
      ) : null}
      {series.map((item) => {
        const rawValue = row?.[item.key];
        const valueText =
          typeof rawValue === 'number' && Number.isFinite(rawValue)
            ? `${new Intl.NumberFormat(locale).format(rawValue)}${item.suffix ?? ''}`
            : unavailable;
        return (
          <div key={item.key} className="mt-1 flex items-center justify-between gap-4 text-sm">
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              <span className="text-muted-foreground">{item.label}:</span>
            </div>
            <span className="text-foreground font-bold">{valueText}</span>
          </div>
        );
      })}
    </div>
  );
}

export function EntryFlowChart({
  data,
  entriesLabel,
  exitsLabel,
  locale = 'en',
  unavailable = 'Unavailable',
  showBaseline = false,
}: {
  data: EntryFlowTrendPoint[];
  entriesLabel: string;
  exitsLabel: string;
  locale?: string;
  unavailable?: string;
  showBaseline?: boolean;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="label"
          stroke="hsl(var(--muted-foreground))"
          fontSize={11}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          stroke="hsl(var(--muted-foreground))"
          fontSize={11}
          tickLine={false}
          axisLine={false}
          domain={showBaseline ? [0, (maximum: number) => Math.max(1, maximum || 0)] : undefined}
        />
        {showBaseline && <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" />}
        <Tooltip
          content={
            <ChartTooltip
              locale={locale}
              unavailable={unavailable}
              series={[
                { key: 'entries', label: entriesLabel, color: '#3b82f6' },
                { key: 'exits', label: exitsLabel, color: '#f97316' },
              ]}
            />
          }
          cursor={TOOLTIP_CURSOR}
        />
        <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
        <Bar
          dataKey="entries"
          name={entriesLabel}
          fill="#3b82f6"
          barSize={20}
          radius={[2, 2, 0, 0]}
          opacity={0.8}
        />
        <Bar
          dataKey="exits"
          name={exitsLabel}
          fill="#f97316"
          barSize={20}
          radius={[2, 2, 0, 0]}
          opacity={0.8}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function CaptureRateChart({
  data,
  copy,
  locale,
}: {
  data: ConversionPoint[];
  copy: AnalyticsCopy['charts'];
  locale: string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="label"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          yAxisId="left"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          yAxisId="right"
          orientation="right"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
          tickFormatter={(val: number) => `${val}%`}
        />
        <Tooltip
          content={
            <ChartTooltip
              locale={locale}
              unavailable={copy.unavailable}
              series={[
                { key: 'passageFlow', label: copy.passageEntries, color: '#475569' },
                { key: 'storeEntries', label: copy.storeEntries, color: '#3b82f6' },
                { key: 'conversionRate', label: copy.captureRate, color: '#a855f7', suffix: '%' },
              ]}
            />
          }
          cursor={TOOLTIP_CURSOR}
        />
        <Legend />
        <Bar
          yAxisId="left"
          dataKey="passageFlow"
          name={copy.passageEntries}
          fill="#475569"
          barSize={24}
          radius={[2, 2, 0, 0]}
          opacity={0.5}
        />
        <Bar
          yAxisId="left"
          dataKey="storeEntries"
          name={copy.storeEntries}
          fill="#3b82f6"
          barSize={24}
          radius={[2, 2, 0, 0]}
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="conversionRate"
          name={`${copy.captureRate} %`}
          stroke="#a855f7"
          strokeWidth={3}
          dot={{ r: 4, fill: '#a855f7', strokeWidth: 0 }}
          activeDot={{ r: 6 }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function PanelTrendChart({
  data,
  copy,
  locale,
}: {
  data: PanelPoint[];
  copy: AnalyticsCopy['charts'];
  locale: string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="label"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          yAxisId="left"
          orientation="left"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          yAxisId="right"
          orientation="right"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip
          content={
            <ChartTooltip
              locale={locale}
              unavailable={copy.unavailable}
              series={[
                { key: 'entries', label: copy.entries, color: '#3b82f6' },
                { key: 'exits', label: copy.exits, color: '#f43f5e' },
                { key: 'directReading', label: copy.directReading, color: '#10b981' },
                {
                  key: 'peakDirectReading',
                  label: copy.peakDirectReading,
                  color: '#f59e0b',
                },
              ]}
            />
          }
          cursor={TOOLTIP_CURSOR}
        />
        <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
        <Bar
          yAxisId="left"
          dataKey="entries"
          name={copy.entries}
          fill="#3b82f6"
          barSize={12}
          radius={[2, 2, 0, 0]}
          opacity={0.8}
        />
        <Bar
          yAxisId="left"
          dataKey="exits"
          name={copy.exits}
          fill="#f43f5e"
          barSize={12}
          radius={[2, 2, 0, 0]}
          opacity={0.7}
        />
        <Line
          yAxisId="right"
          dataKey="directReading"
          name={copy.directReading}
          stroke="#10b981"
          strokeWidth={3}
          dot={false}
          connectNulls={false}
        />
        <Line
          yAxisId="right"
          dataKey="peakDirectReading"
          name={copy.peakDirectReading}
          stroke="#f59e0b"
          strokeWidth={2}
          strokeDasharray="4 4"
          dot={false}
          connectNulls={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function PanelPatternChart({
  data,
  copy,
  locale,
}: {
  data: PatternPoint[];
  copy: AnalyticsCopy['charts'];
  locale: string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="time"
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          stroke="hsl(var(--muted-foreground))"
          fontSize={10}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip
          content={
            <ChartTooltip
              locale={locale}
              unavailable={copy.unavailable}
              series={[
                {
                  key: 'averageDirectReading',
                  label: copy.averageDirectReading,
                  color: '#8b5cf6',
                },
              ]}
            />
          }
          cursor={TOOLTIP_CURSOR}
        />
        <Bar
          dataKey="averageDirectReading"
          name={copy.averageDirectReading}
          fill="#8b5cf6"
          radius={[4, 4, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

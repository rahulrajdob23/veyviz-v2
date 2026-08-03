'use client';

// recharts is the single largest thing on the Analytics screen and every chart below only draws
// once its history has arrived from the server. Keeping the chart JSX in its own module lets
// app/[locale]/analytics/page.tsx pull it in with next/dynamic, so the numbers, filters and
// leaderboards paint without waiting for the charting library — and so recharts stops being
// server-rendered into the route's server bundle, which nothing ever reads.

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export type TrendPoint = {
  label: string;
  _sortKey: number | string;
  occupancy: number;
  flow: number;
  avgDwell: number;
};

export type ConversionPoint = {
  label: string;
  passageFlow: number;
  storeEntries: number;
  conversionRate: number;
};

export type PanelPoint = {
  label: string;
  entries: number;
  trueOccupancy: number;
  peakOccupancy: number;
};

export type PatternPoint = { time: string; avgValue: number };

type TooltipEntry = {
  name?: string;
  value?: unknown;
  color?: string;
  fill?: string;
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

function ChartTooltip({ active, payload, label }: TooltipProps) {
  const entries: TooltipEntry[] = Array.isArray(payload) ? (payload as TooltipEntry[]) : [];
  const labelText = typeof label === 'string' || typeof label === 'number' ? String(label) : '';
  if (!active || !entries.length) return null;
  return (
    <div className="bg-card border-border z-50 min-w-[150px] rounded-lg border p-3 shadow-xl">
      {labelText ? (
        <p className="text-muted-foreground mb-2 text-sm font-bold">{labelText}</p>
      ) : null}
      {entries.map((entry, i) => {
        const nameStr = typeof entry.name === 'string' ? entry.name : 'Value';
        const valueText =
          typeof entry.value === 'object'
            ? JSON.stringify(entry.value ?? '')
            : String(entry.value ?? '');
        return (
          <div key={i} className="mt-1 flex items-center justify-between gap-4 text-sm">
            <div className="flex items-center gap-2">
              <div
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color || entry.fill || '#fff' }}
              />
              <span className="text-muted-foreground capitalize">{nameStr}:</span>
            </div>
            <span className="text-foreground font-bold">
              {valueText}{' '}
              {nameStr.includes('Conversion Rate') ||
              nameStr.includes('Capture') ||
              nameStr.includes('%')
                ? '%'
                : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function GlobalFlowChart({ data }: { data: TrendPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data}>
        <defs>
          <linearGradient id="colorOcc" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="label"
          stroke="hsl(var(--muted-foreground))"
          fontSize={11}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          yAxisId="left"
          stroke="hsl(var(--muted-foreground))"
          fontSize={11}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          yAxisId="right"
          orientation="right"
          stroke="hsl(var(--muted-foreground))"
          fontSize={11}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip content={<ChartTooltip />} cursor={TOOLTIP_CURSOR} />
        <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
        <Bar
          yAxisId="left"
          dataKey="flow"
          name="Flow Rate (Entries)"
          fill="#3b82f6"
          barSize={20}
          radius={[2, 2, 0, 0]}
          opacity={0.8}
        />
        <Area
          yAxisId="right"
          type="monotone"
          dataKey="occupancy"
          name="Avg Occupancy"
          stroke="#10b981"
          strokeWidth={3}
          fill="url(#colorOcc)"
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="avgDwell"
          name="Avg Dwell (Mins)"
          stroke="#f59e0b"
          strokeWidth={2}
          strokeDasharray="5 5"
          dot={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function CaptureRateChart({ data }: { data: ConversionPoint[] }) {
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
        <Tooltip content={<ChartTooltip />} cursor={TOOLTIP_CURSOR} />
        <Legend />
        <Bar
          yAxisId="left"
          dataKey="passageFlow"
          name="Passage Flow (People)"
          fill="#475569"
          barSize={24}
          radius={[2, 2, 0, 0]}
          opacity={0.5}
        />
        <Bar
          yAxisId="left"
          dataKey="storeEntries"
          name="Store Entries"
          fill="#3b82f6"
          barSize={24}
          radius={[2, 2, 0, 0]}
        />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="conversionRate"
          name="Capture Rate %"
          stroke="#a855f7"
          strokeWidth={3}
          dot={{ r: 4, fill: '#a855f7', strokeWidth: 0 }}
          activeDot={{ r: 6 }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function PanelTrendChart({ data }: { data: PanelPoint[] }) {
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
        <Tooltip content={<ChartTooltip />} cursor={TOOLTIP_CURSOR} />
        <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
        <Bar
          yAxisId="left"
          dataKey="entries"
          name="Flow Volume"
          fill="#3b82f6"
          barSize={16}
          radius={[2, 2, 0, 0]}
          opacity={0.8}
        />
        <Line
          yAxisId="right"
          dataKey="trueOccupancy"
          name="Density / Occupancy"
          stroke="#10b981"
          strokeWidth={3}
          dot={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function PanelPatternChart({ data }: { data: PatternPoint[] }) {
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
        <Tooltip content={<ChartTooltip />} cursor={TOOLTIP_CURSOR} />
        <Bar dataKey="avgValue" name="Avg Volume" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

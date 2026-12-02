'use client';

// recharts is ~104 kB gzipped and was landing in the dashboard's First Load JS even though every
// chart on this screen only renders once its history has arrived. Keeping the chart JSX in its own
// module lets hub-dashboard.tsx pull it in with next/dynamic, so the page paints without it.

import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState, type ComponentRef } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { formatDashboardDateTime, formatDashboardTime } from './dashboard-format';
import { selectPeopleHistoryReading, type PeopleHistoryClick, type PeopleHistoryPoint } from './people-history';

const TOOLTIP_STYLE = {
  background: 'hsl(var(--card))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 8,
  padding: '10px 14px',
  fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
  fontSize: 12,
  backdropFilter: 'blur(8px)',
} as const;

const TOOLTIP_CURSOR = {
  stroke: 'hsl(var(--muted-foreground))',
  strokeWidth: 1,
  strokeDasharray: '4 4',
} as const;

const AXIS_TICK = {
  fill: 'hsl(var(--muted-foreground))',
  fontSize: 10,
  fontFamily: 'inherit',
} as const;

const ACTIVE_DOT = {
  r: 4,
  fill: 'hsl(var(--primary))',
  stroke: 'hsl(var(--background))',
  strokeWidth: 2,
} as const;

function AreaGradient({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
        <stop offset="60%" stopColor="hsl(var(--primary))" stopOpacity={0.08} />
        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
      </linearGradient>
    </defs>
  );
}

// A null value is a source-reported gap; available estimates, including zero, stay numeric.
export type MallEstimateHistoryPoint = { observedAt: string; value: number | null };

const ENTRY_COLOR = 'hsl(161 70% 34%)';
const EXIT_COLOR = 'hsl(25 90% 43%)';

function CrossingMark({ cx, cy, offset, color }: { cx?: number; cy?: number; offset: number; color: string }) {
  if (typeof cx !== 'number' || typeof cy !== 'number' || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const [width, height] = offset < 0 ? [4, 8] : [6, 4];
  return <rect x={cx + offset - width / 2} y={cy - height / 2} width={width} height={height} rx={1} fill={color} />;
}

export function OccupancyTrendChart({
  data,
  from,
  to,
  showBaseline = false,
}: {
  data: PeopleHistoryPoint[];
  from: number;
  to: number;
  showBaseline?: boolean;
}) {
  const t = useTranslations('dashboard');
  const flow = useTranslations('analytics.entryFlow');
  const locale = useLocale();
  const hasOccupancy = data.some((point) => point.value !== null);
  const hasCrossings = data.some((point) => point.crossings);
  const HistoryChart = hasCrossings ? ComposedChart : AreaChart;
  const chart = useRef<ComponentRef<typeof ComposedChart>>(null);
  const [historyClick, setHistoryClick] = useState<PeopleHistoryClick | null>(null);
  const clickedReading = historyClick && selectPeopleHistoryReading(data, undefined, historyClick).crossings;

  return (
    <div className="h-full w-full" onKeyDownCapture={() => setHistoryClick(null)}>
    <ResponsiveContainer width="100%" height="100%">
      <HistoryChart
        ref={chart}
        accessibilityLayer
        data={data}
        margin={{ top: 8, right: hasCrossings ? 0 : 8, left: -12, bottom: 0 }}
        onClick={hasCrossings ? (state, event) => {
          const scale = chart.current?.getXScaleByAxisId('0');
          if (typeof scale !== 'function' || !('invert' in scale) || typeof scale.invert !== 'function') return;
          const target = event.currentTarget;
          const bounds = target.getBoundingClientRect();
          const x = target instanceof HTMLElement && bounds.width > 0
            ? (event.clientX - bounds.left) * target.offsetWidth / bounds.width
            : state.chartX;
          if (typeof x !== 'number') return;
          setHistoryClick({ at: Number(scale.invert(x)), nearStart: Number(scale.invert(x - 8)), nearEnd: Number(scale.invert(x + 8)) });
        } : undefined}
      >
        <CartesianGrid
          strokeDasharray="4 4"
          stroke="hsl(var(--border))"
          strokeOpacity={0.4}
          vertical={false}
        />

        <XAxis
          dataKey="ts"
          type="number"
          scale="time"
          domain={[from, to]}
          ticks={Array.from({ length: 7 }, (_, index) => from + ((to - from) * index) / 6)}
          allowDataOverflow
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: 'hsl(var(--border))', strokeOpacity: 0.4 }}
          interval="preserveStartEnd"
          tickFormatter={(value) => {
            return formatDashboardTime(value, locale, {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            });
          }}
        />

        <YAxis yAxisId="inside" hide={!hasOccupancy && !showBaseline} tick={AXIS_TICK}
          tickLine={false} axisLine={false} width={40} allowDecimals={false}
          domain={showBaseline ? [0, (maximum: number) => Math.max(1, maximum || 0)] : undefined} />
        {showBaseline && <ReferenceLine yAxisId="inside" y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" />}
        {hasCrossings && (
          <YAxis yAxisId="crossings" orientation="right" tick={AXIS_TICK} tickLine={false} axisLine={false} width={36} allowDecimals={false} />
        )}

        {hasCrossings && <Legend content={() => (
          <ul className="text-muted-foreground mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs">
            {hasOccupancy && <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="bg-primary size-2 rounded-full" />{t('occupancy.insideScale')}
            </li>}
            <li className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              <span>{t('occupancy.crossingsScale')}</span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-2.5 w-1 rounded-sm" style={{ background: ENTRY_COLOR }} />{flow('seriesEntries')}
              </span>
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="h-1 w-2 rounded-sm" style={{ background: EXIT_COLOR }} />{flow('seriesExits')}
              </span>
            </li>
          </ul>
        )} />}

        <RTooltip
          trigger={hasCrossings ? 'click' : 'hover'}
          filterNull={false}
          content={({ active, payload }) => {
            if (active && payload && payload.length) {
              const d = payload[0].payload as PeopleHistoryPoint | undefined;
              const { occupancy, crossings: interval } = selectPeopleHistoryReading(data, d, hasCrossings ? historyClick : null);
              const timestamp = occupancy?.ts ?? interval?.start;
              if (timestamp === undefined) return null;
              const shortTime = (ts: number) => formatDashboardTime(ts, locale, { hour: '2-digit', minute: '2-digit' });
              return (
                <div className="shadow-xl" style={TOOLTIP_STYLE}>
                  <p
                    className="text-primary"
                    style={{ fontWeight: 700, marginBottom: 6, fontSize: 13 }}
                  >
                    {formatDashboardDateTime(timestamp, locale)}
                  </p>
                  {occupancy && <p className="text-foreground">{t('occupancy.insideSeries')} {occupancy.value}</p>}
                  {interval && (
                    <div className={occupancy ? 'mt-2' : undefined}>
                      <p className="text-muted-foreground">{shortTime(interval.start)} – {shortTime(interval.end)}</p>
                      {interval.entries !== null && <p className="text-foreground">{flow('seriesEntries')} {interval.entries}</p>}
                      {interval.exits !== null && <p className="text-foreground">{flow('seriesExits')} {interval.exits}</p>}
                    </div>
                  )}
                </div>
              );
            }
            return null;
          }}
          cursor={historyClick && !clickedReading ? false : TOOLTIP_CURSOR}
        />

        {hasOccupancy && <Area
          yAxisId="inside"
          dataKey="value"
          name={t('occupancy.insideSeries')}
          stroke="none"
          fill="none"
          dot={{ r: 2, fill: 'hsl(var(--primary))' }}
          activeDot={ACTIVE_DOT}
          connectNulls={false}
          isAnimationActive={false}
        />}
        {hasCrossings && <Line
          yAxisId="crossings"
          dataKey="crossings.entries"
          name={flow('seriesEntries')}
          stroke="none"
          dot={<CrossingMark offset={-3} color={ENTRY_COLOR} />}
          activeDot={false}
          isAnimationActive={false}
        />}
        {hasCrossings && <Line
          yAxisId="crossings"
          dataKey="crossings.exits"
          name={flow('seriesExits')}
          stroke="none"
          dot={<CrossingMark offset={3} color={EXIT_COLOR} />}
          activeDot={false}
          isAnimationActive={false}
        />}
      </HistoryChart>
    </ResponsiveContainer>
    </div>
  );
}

export type PeopleCountPoint = { ts: number; value: number };

/**
 * The zone timeline and the camera timeline were byte-identical apart from the gradient id, the
 * container height, and whether the x axis shows seconds.
 */
export function PeopleCountTimelineChart({
  data,
  gradientId,
  height,
  showSeconds = false,
}: {
  data: PeopleCountPoint[];
  gradientId: string;
  height: string;
  showSeconds?: boolean;
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();

  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <AreaGradient id={gradientId} />
        <CartesianGrid
          strokeDasharray="4 4"
          stroke="hsl(var(--border))"
          strokeOpacity={0.4}
          vertical={false}
        />
        <XAxis
          dataKey="ts"
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: 'hsl(var(--border))', strokeOpacity: 0.4 }}
          tickFormatter={(value) => {
            if (typeof value !== 'number') return String(value);
            return formatDashboardTime(value, locale, {
              hour: '2-digit',
              minute: '2-digit',
              ...(showSeconds ? { second: '2-digit' as const } : {}),
              hour12: false,
            });
          }}
        />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={40} />
        <RTooltip
          content={({ active, payload, label }) => {
            if (active && payload && payload.length) {
              const val = payload[0].value;
              return (
                <div className="shadow-xl" style={TOOLTIP_STYLE}>
                  <p
                    className="text-primary"
                    style={{ fontWeight: 700, marginBottom: 6, fontSize: 13 }}
                  >
                    {typeof label === 'number' ? formatDashboardDateTime(label, locale) : label}
                  </p>
                  <p className="text-foreground" style={{ margin: '2px 0' }}>
                    {t('floorDetails.peopleCount')}{' '}
                    <span className="text-primary" style={{ fontWeight: 600 }}>
                      {val}
                    </span>
                  </p>
                </div>
              );
            }
            return null;
          }}
          cursor={TOOLTIP_CURSOR}
        />
        <Area
          dataKey="value"
          stroke="none"
          fill="none"
          dot={{ r: 2, fill: 'hsl(var(--primary))' }}
          activeDot={ACTIVE_DOT}
          connectNulls={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

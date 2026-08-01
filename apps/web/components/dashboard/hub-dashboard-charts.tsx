'use client';

// recharts is ~104 kB gzipped and was landing in the dashboard's First Load JS even though every
// chart on this screen only renders once its history has arrived. Keeping the chart JSX in its own
// module lets hub-dashboard.tsx pull it in with next/dynamic, so the page paints without it.

import { useLocale, useTranslations } from 'next-intl';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { formatDashboardDateTime, formatDashboardTime } from './dashboard-format';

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

export type OccupancyTrendPoint = {
  ts: number;
  t: string;
  v: number | null;
  min: number | null;
  max: number | null;
  count: number;
};

export function OccupancyTrendChart({
  data,
  showBars,
}: {
  data: OccupancyTrendPoint[];
  showBars: boolean;
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
        <AreaGradient id="areaGrad" />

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
          interval="preserveStartEnd"
          tickFormatter={(value) => {
            return formatDashboardTime(value, locale, {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            });
          }}
        />

        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={40} />

        <RTooltip
          content={({ active, payload }) => {
            if (active && payload && payload.length) {
              const d = payload[0].payload;
              if (!d || d.v === null) return null;
              return (
                <div className="shadow-xl" style={TOOLTIP_STYLE}>
                  <p
                    className="text-primary"
                    style={{ fontWeight: 700, marginBottom: 6, fontSize: 13 }}
                  >
                    {d.t}
                  </p>
                  <p className="text-foreground" style={{ margin: '2px 0' }}>
                    {t('occupancy.average')}{' '}
                    <span className="text-primary" style={{ fontWeight: 600 }}>
                      {d.v}
                    </span>
                  </p>
                  <p className="text-muted-foreground" style={{ margin: '2px 0' }}>
                    {t('occupancy.minimum')} <span className="text-sky-400">{d.min ?? '-'}</span>
                    {' - '}
                    {t('occupancy.maximum')} <span className="text-rose-400">{d.max ?? '-'}</span>
                  </p>
                  <p className="text-muted-foreground" style={{ margin: '2px 0' }}>
                    {t('occupancy.samples', { count: d.count })}
                  </p>
                </div>
              );
            }
            return null;
          }}
          cursor={TOOLTIP_CURSOR}
        />

        {showBars && <Bar dataKey="v" fill="url(#areaGrad)" opacity={0.6} radius={[2, 2, 0, 0]} />}

        <Area
          type="monotone"
          dataKey="v"
          name={t('occupancy.seriesName')}
          stroke="hsl(var(--primary))"
          strokeWidth={2}
          fill="url(#areaGrad)"
          dot={false}
          activeDot={ACTIVE_DOT}
          connectNulls={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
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
          type="monotone"
          dataKey="value"
          stroke="hsl(var(--primary))"
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          dot={false}
          activeDot={ACTIVE_DOT}
          connectNulls={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

'use client';

import React, { useMemo } from 'react';
import {
  Users,
  Activity,
  Video,
  AlertTriangle,
  Clock,
  TrendingUp,
  MapPin,
  AlertOctagon,
  Layers,
  Thermometer,
  Radio,
} from 'lucide-react';

export type OperationalReportData = {
  siteName: string;
  generatedAt: string;
  window: string;
  summary: string;
  kpis: {
    occupancy: number;
    peakOccupancy: number;
    peakTime: string;
    cameraHealth: number;
    activeAlerts: number;
    avgDwellTime: string;
  };
  floors: Array<{
    id: string;
    name: string;
    capacity: number;
    occupancy: number;
    occupancyPeak: number;
    occupancyTrend: 'up' | 'down' | 'flat';
    temperature: number;
    humidity: number;
    cameras: { total: number; online: number };
    alerts: {
      total?: number;
      operational?: number;
      suspicious?: number;
      byCategory?: Array<{ category: string; count: number }>;
    };
    zones: Array<{
      name: string;
      occupancy: number;
      status: 'healthy' | 'attention' | 'critical';
    }>;
  }>;
  alerts: Array<{
    type: string;
    severity: 'critical' | 'attention' | 'low';
    category?: string;
    location: string;
    timestamp: string;
    camera: string;
  }>;
};

function getAlertTotal(alerts: OperationalReportData['floors'][number]['alerts']) {
  if (typeof alerts.total === 'number') {
    return alerts.total;
  }
  if (alerts.byCategory?.length) {
    return alerts.byCategory.reduce((sum, item) => sum + (item.count ?? 0), 0);
  }
  return (alerts.operational ?? 0) + (alerts.suspicious ?? 0);
}

export default function OperationalReport({ data }: { data: OperationalReportData }) {
  return (
    <div className="min-h-screen bg-slate-100 p-6">
      <div className="max-w-6xl mx-auto bg-white shadow-xl rounded-xl overflow-hidden">
        <Header data={data} />
        <div className="grid grid-cols-12 gap-4 p-6">
          <div className="col-span-12">
            <KpiCards kpis={data.kpis} />
          </div>
          <div className="col-span-12 grid grid-cols-12 gap-4">
            <div className="col-span-8">
              <FloorTable floors={data.floors} />
            </div>
            <div className="col-span-4">
              <AlertsPanel alerts={data.alerts} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Header({ data }: { data: OperationalReportData }) {
  return (
    <div className="bg-gradient-to-r from-blue-600 to-blue-700 text-white p-6 flex items-center justify-between">
      <div>
        <div className="text-sm opacity-80">Operations & Alerts Report</div>
        <h1 className="text-2xl font-bold">{data.siteName}</h1>
        <div className="text-sm opacity-80">Window: {data.window}</div>
      </div>
      <div className="text-right">
        <div className="text-sm opacity-80">Generated</div>
        <div className="text-lg font-semibold">{new Date(data.generatedAt).toLocaleString()}</div>
      </div>
    </div>
  );
}

function KpiCards({ kpis }: { kpis: OperationalReportData['kpis'] }) {
  const cards = [
    {
      label: 'Occupancy',
      value: kpis.occupancy.toLocaleString(),
      icon: <Users className="text-blue-500" size={20} />,
      sub: 'Visitors',
    },
    {
      label: 'Peak Occupancy',
      value: kpis.peakOccupancy.toLocaleString(),
      icon: <Activity className="text-orange-500" size={20} />,
      sub: kpis.peakTime,
    },
    {
      label: 'Camera Health',
      value: `${kpis.cameraHealth}%`,
      icon: <Video className="text-green-500" size={20} />,
      sub: 'Online',
    },
    {
      label: 'Active Alerts',
      value: kpis.activeAlerts.toLocaleString(),
      icon: <AlertTriangle className="text-red-500" size={20} />,
      sub: 'Critical/Attention',
    },
    {
      label: 'Avg Dwell Time',
      value: kpis.avgDwellTime,
      icon: <Clock className="text-purple-500" size={20} />,
      sub: 'Per visitor',
    },
  ];

  return (
    <div className="grid grid-cols-5 gap-4">
      {cards.map((card) => (
        <div key={card.label} className="bg-slate-50 rounded-lg p-4 border border-slate-200">
          <div className="flex items-center justify-between">
            <div className="text-sm text-slate-500">{card.label}</div>
            {card.icon}
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-2">{card.value}</div>
          <div className="text-xs text-slate-500 mt-1">{card.sub}</div>
        </div>
      ))}
    </div>
  );
}

function FloorTable({ floors }: { floors: OperationalReportData['floors'] }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
      <div className="p-4 border-b border-slate-200 flex items-center justify-between">
        <div>
          <div className="text-sm text-slate-500">Floor Performance</div>
          <div className="text-lg font-semibold text-slate-900">Occupancy & Alert Health</div>
        </div>
      </div>
      <div className="divide-y divide-slate-200">
        {floors.map((floor) => (
          <FloorRow key={floor.id} floor={floor} />
        ))}
      </div>
    </div>
  );
}

function FloorRow({ floor }: { floor: OperationalReportData['floors'][number] }) {
  const occupancyPct = useMemo(() => Math.round((floor.occupancy / floor.capacity) * 100), [floor]);
  const alertTotal = useMemo(() => getAlertTotal(floor.alerts), [floor.alerts]);
  return (
    <div className="p-4 hover:bg-slate-50 transition-colors">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="bg-blue-50 text-blue-700 px-3 py-1 rounded-full text-xs font-semibold">{floor.name}</div>
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <Layers size={14} /> Capacity {floor.capacity.toLocaleString()}
          </div>
        </div>
        <div className="text-xs text-slate-500 flex items-center gap-2">
          <Thermometer size={14} /> {floor.temperature}°C
          <Radio size={14} /> {floor.humidity}%
        </div>
      </div>

      <div className="grid grid-cols-5 gap-4 mt-3 text-sm">
        <Kpi label="Occupancy" value={`${floor.occupancy.toLocaleString()} (${occupancyPct}%)`} icon={<Users size={14} />} />
        <Kpi label="Peak" value={floor.occupancyPeak.toLocaleString()} icon={<TrendingUp size={14} />} />
        <Kpi label="Cameras" value={`${floor.cameras.online}/${floor.cameras.total} online`} icon={<Video size={14} />} />
        <Kpi label="Alerts" value={alertTotal} icon={<AlertOctagon size={14} />} />
        <Kpi label="Trend" value={floor.occupancyTrend.toUpperCase()} icon={<Activity size={14} />} />
      </div>

      <div className="grid grid-cols-3 gap-3 mt-3">
        {floor.zones.map((zone) => (
          <div key={zone.name} className="border border-slate-200 rounded-lg p-3">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <div className="flex items-center gap-1">
                <MapPin size={14} /> {zone.name}
              </div>
              <StatusPill status={zone.status} />
            </div>
            <div className="text-lg font-bold text-slate-900 mt-1">{zone.occupancy.toLocaleString()}</div>
            <div className="text-xs text-slate-500">Visitors</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: 'healthy' | 'attention' | 'critical' }) {
  const color =
    status === 'healthy' ? 'bg-green-100 text-green-700' : status === 'attention' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700';
  return <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${color}`}>{status}</span>;
}

function Kpi({ label, value, icon }: { label: string; value: string | number; icon: React.ReactNode }) {
  return (
    <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
      <div className="flex items-center gap-1 text-xs text-slate-600">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-base font-semibold text-slate-900 mt-1">{value}</div>
    </div>
  );
}

function AlertsPanel({ alerts }: { alerts: OperationalReportData['alerts'] }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm h-full">
      <div className="p-4 border-b border-slate-200">
        <div className="text-sm text-slate-500">Recent Alerts</div>
        <div className="text-lg font-semibold text-slate-900">Last 24h</div>
      </div>
      <div className="divide-y divide-slate-200 max-h-[420px] overflow-auto">
        {alerts.map((alert, idx) => (
          <div key={idx} className="p-4 hover:bg-slate-50 transition-colors">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SeverityDot severity={alert.severity} />
                <div className="font-semibold text-slate-900">{alert.type}</div>
              </div>
              <div className="text-xs text-slate-500">{new Date(alert.timestamp).toLocaleString()}</div>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {alert.location} • {alert.camera}
              {alert.category ? ` • ${alert.category}` : ''}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SeverityDot({ severity }: { severity: OperationalReportData['alerts'][number]['severity'] }) {
  const color =
    severity === 'critical' ? 'bg-red-500' : severity === 'attention' ? 'bg-amber-500' : 'bg-slate-400';
  return <span className={`inline-block w-2 h-2 rounded-full ${color}`} />;
}

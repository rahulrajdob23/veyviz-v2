/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { OccupancyTrendChart, PeopleCountTimelineChart } from './hub-dashboard-charts';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

const mockAreas: Array<Record<string, unknown>> = [];
const mockReferenceLines: Array<Record<string, unknown>> = [];
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));
jest.mock('recharts', () => {
  const React = jest.requireActual<typeof import('react')>(require.resolve('react', { paths: [require.resolve('react-dom')] }));
  const container = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Area: (props: Record<string, unknown>) => { mockAreas.push(props); return null; },
    ReferenceLine: (props: Record<string, unknown>) => { mockReferenceLines.push(props); return null; },
    AreaChart: ({ children }: { children?: React.ReactNode }) => React.createElement('svg', null, children), CartesianGrid: () => null, ResponsiveContainer: container,
    Tooltip: () => null, XAxis: () => null, YAxis: () => null,
  };
});

describe('sampled count charts', () => {
  it('renders recorded points without interpolating between observations', async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    const root = createRoot(host);
    mockAreas.length = 0;
    await act(async () => root.render(<>
      <OccupancyTrendChart from={0} to={3} data={[{ ts: 0, value: 1 }, { ts: 1, value: 0 }, { ts: 2, value: null }, { ts: 3, value: 1 }]} />
      <PeopleCountTimelineChart data={[{ ts: 0, value: 0 }, { ts: 3, value: 1 }]} gradientId="test" height="100%" />
    </>));
    expect(mockAreas).toHaveLength(2);
    for (const area of mockAreas) {
      expect(area).toMatchObject({ dataKey: 'value', stroke: 'none', fill: 'none', connectNulls: false });
      expect(area.dot).toMatchObject({ r: 2 });
    }
    await act(async () => root.unmount());
  });

  it('draws a zero guide independently of measured occupancy', async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement('div'));
    mockAreas.length = 0;
    mockReferenceLines.length = 0;
    await act(async () => root.render(<OccupancyTrendChart from={0} to={3} data={[]} showBaseline />));
    expect(mockReferenceLines).toEqual([expect.objectContaining({ y: 0, yAxisId: 'inside' })]);
    expect(mockAreas).toHaveLength(0);
    await act(async () => root.unmount());
  });
});

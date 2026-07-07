import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export type PerimeterItem = {
  id: string;
  slug: string;
  label: string;
  latestCount: number;
  type: 'perimeter' | 'footfall';
  cameraId: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  lastUpdated?: number;
};

export type HistoryPoint = { t: string; value: number };

interface AnalyticsState {
  perimeters: PerimeterItem[];
  history: Record<string, HistoryPoint[]>;
  previousCounts: Record<string, number>;
  lastUpdated: number;

  setPerimeters: (items: PerimeterItem[]) => void;
  // Batch update to handle high-frequency WS events efficiently
  batchUpdate: (
    items: PerimeterItem[],
    historyUpdates: Record<string, HistoryPoint[]>,
    prevCountUpdates: Record<string, number>,
  ) => void;
}

export const useAnalyticsStore = create<AnalyticsState>()(
  persist(
    (set) => ({
      perimeters: [],
      history: {},
      previousCounts: {},
      lastUpdated: 0,

      setPerimeters: (items) => set({ perimeters: items, lastUpdated: Date.now() }),

      batchUpdate: (items, historyUpdates, prevCountUpdates) =>
        set((state) => {
          const nextHistory = { ...state.history };

          Object.entries(historyUpdates).forEach(([id, points]) => {
            const current = nextHistory[id] || [];
            // Keep last 30 points, append new ones
            const next = [...current, ...points].slice(-30);
            nextHistory[id] = next;
          });

          return {
            perimeters: items,
            history: nextHistory,
            previousCounts: { ...state.previousCounts, ...prevCountUpdates },
            lastUpdated: Date.now(),
          };
        }),
    }),
    {
      name: 'veyviz-analytics-persistence',
      storage: createJSONStorage(() => sessionStorage),
      // We persist everything so the dashboard looks "alive" immediately
      partialize: (state) => ({
        perimeters: state.perimeters,
        history: state.history,
        previousCounts: state.previousCounts,
        lastUpdated: state.lastUpdated,
      }),
    },
  ),
);

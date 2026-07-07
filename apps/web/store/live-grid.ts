import { create } from 'zustand';

export type StreamQuality = 'hd' | 'sd';

interface LiveGridState {
  focusedIndex: number;
  fullscreenCameraId: string | null;
  qualityByCamera: Record<string, StreamQuality>;
  setFocusedIndex: (index: number) => void;
  setFullscreenCamera: (cameraId: string | null) => void;
  setCameraQuality: (cameraId: string, quality: StreamQuality) => void;
  reset: () => void;
}

export const useLiveGridStore = create<LiveGridState>((set) => ({
  focusedIndex: 0,
  fullscreenCameraId: null,
  qualityByCamera: {},
  setFocusedIndex: (index) => set({ focusedIndex: index }),
  setFullscreenCamera: (cameraId) => set({ fullscreenCameraId: cameraId }),
  setCameraQuality: (cameraId, quality) =>
    set((state) => ({
      qualityByCamera: {
        ...state.qualityByCamera,
        [cameraId]: quality,
      },
    })),
  reset: () => set({ focusedIndex: 0, fullscreenCameraId: null, qualityByCamera: {} }),
}));

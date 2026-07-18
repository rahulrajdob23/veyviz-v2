export const mobileTestIds = {
  live: {
    cameraCard: (cameraId: string) => `live.camera.card.${cameraId}`,
    searchClear: 'live.search.clear',
    searchInput: 'live.search.input',
  },
} as const;

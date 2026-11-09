export type RecordingListQuery = {
  page?: number;
  limit?: number;
  camera?: string;
  cameraId?: string;
  cameraResourceId?: string;
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  order?: 'startedAt_desc' | 'startedAt_asc';
  from?: number;
  to?: number;
};

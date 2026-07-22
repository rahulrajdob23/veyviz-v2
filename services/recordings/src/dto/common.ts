export type RecordingListQuery = {
  page?: number;
  limit?: number;
  camera?: string;
  cameraId?: string;
  cameraResourceId?: string;
  siteId?: string;
  order?: 'startedAt_desc' | 'startedAt_asc';
  from?: number;
  to?: number;
};

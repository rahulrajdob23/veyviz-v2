export type RecordingListQuery = {
  page?: number;
  limit?: number;
  camera?: string;
  cameraId?: string;
  cameraIds?: string[];
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  from?: number;
  to?: number;
};

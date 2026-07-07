export type TimelineWindowConfig = {
  mallWindowMs: number;
  floorWindowMs: number;
  zoneWindowMs: number;
  cameraWindowMs: number;
  bucketMs: {
    mall: number;
    floor: number;
    zone: number;
    camera: number;
  };
};

export const timelineConfig: TimelineWindowConfig = {
  mallWindowMs: 24 * 60 * 60 * 1000, // 24h
  floorWindowMs: 6 * 60 * 60 * 1000, // 6h
  zoneWindowMs: 6 * 60 * 60 * 1000, // 6h
  cameraWindowMs: 60 * 60 * 1000, // 1h
  bucketMs: {
    mall: 60 * 60 * 1000, // per hour
    floor: 30 * 60 * 1000, // per 30 minutes
    zone: 30 * 60 * 1000,
    camera: 1000, // per second
  },
};

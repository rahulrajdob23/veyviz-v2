export const DEFAULT_REGION = 'us-east-1';

export const SERVICE_NAMES = {
  API_GATEWAY: 'api-gateway',
  MQTT_BRIDGE: 'mqtt-bridge',
  SIGNALING: 'signaling',
  ALERTS: 'alerts',
} as const;

export const WEBSOCKET_EVENTS = {
  JOIN: 'join',
  SIGNAL: 'signal',
  HEARTBEAT: 'heartbeat',
} as const;

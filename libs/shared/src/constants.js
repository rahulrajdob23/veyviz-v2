'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.WEBSOCKET_EVENTS = exports.SERVICE_NAMES = exports.DEFAULT_REGION = void 0;
exports.DEFAULT_REGION = 'us-east-1';
exports.SERVICE_NAMES = {
  API_GATEWAY: 'api-gateway',
  MQTT_BRIDGE: 'mqtt-bridge',
  SIGNALING: 'signaling',
  ALERTS: 'alerts',
};
exports.WEBSOCKET_EVENTS = {
  JOIN: 'join',
  SIGNAL: 'signal',
  HEARTBEAT: 'heartbeat',
};

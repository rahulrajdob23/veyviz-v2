import http from 'node:http';
import type { RuntimeConfigStatus } from '@veyviz/runtime-config';
import { buildControllerHealth } from './status';

export interface HealthServerState {
  startedAt: string;
  lastStatus: RuntimeConfigStatus | null;
  lastFailureAt?: string | null;
  lastFailureReason?: string | null;
}

export function createHealthServer(state: HealthServerState): http.Server {
  return http.createServer((_req, res) => {
    const health = buildControllerHealth({
      startedAt: state.startedAt,
      lastStatus: state.lastStatus,
      lastFailureAt: state.lastFailureAt,
      lastFailureReason: state.lastFailureReason,
    });
    res.writeHead(health.ok ? 200 : 503, { 'content-type': 'application/json' });
    res.end(`${JSON.stringify(health, null, 2)}\n`);
  });
}

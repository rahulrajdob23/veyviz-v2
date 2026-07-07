import { InternalRpcCircuitOpenError } from './errors';
import type { InternalRpcTraceContext } from './types';

export type CircuitBreakerState = 'closed' | 'open' | 'half-open';

export type CircuitBreakerSnapshot = {
  name: string;
  state: CircuitBreakerState;
  failures: number;
  openedAt: number;
  failureThreshold: number;
  resetAfterMs: number;
};

export type CircuitBreakerOptions = {
  name: string;
  failureThreshold?: number;
  resetAfterMs?: number;
  now?: () => number;
};

export class CircuitBreaker {
  readonly name: string;
  private readonly failureThreshold: number;
  private readonly resetAfterMs: number;
  private readonly now: () => number;
  private failures = 0;
  private openedAt = 0;
  private stateValue: CircuitBreakerState = 'closed';

  constructor(options: CircuitBreakerOptions) {
    this.name = options.name;
    this.failureThreshold = options.failureThreshold ?? 5;
    this.resetAfterMs = options.resetAfterMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  state(): CircuitBreakerState {
    if (
      this.stateValue === 'open'
      && this.openedAt > 0
      && this.now() - this.openedAt >= this.resetAfterMs
    ) {
      this.stateValue = 'half-open';
    }
    return this.stateValue;
  }

  beforeRequest(command: string, trace?: InternalRpcTraceContext) {
    if (this.state() === 'open') {
      throw new InternalRpcCircuitOpenError(command, trace);
    }
  }

  recordSuccess() {
    this.failures = 0;
    this.openedAt = 0;
    this.stateValue = 'closed';
  }

  recordFailure() {
    this.failures += 1;
    if (this.failures >= this.failureThreshold) {
      this.stateValue = 'open';
      this.openedAt = this.now();
    }
  }

  snapshot(): CircuitBreakerSnapshot {
    return {
      name: this.name,
      state: this.state(),
      failures: this.failures,
      openedAt: this.openedAt,
      failureThreshold: this.failureThreshold,
      resetAfterMs: this.resetAfterMs
    };
  }
}

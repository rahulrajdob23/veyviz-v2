import { ServiceUnavailableException } from '@nestjs/common';

type WaitingPrint = { start: () => void; timer?: ReturnType<typeof setTimeout> };

/** One printer per pod; immutable storage remains the cross-pod winner. */
export class ReportArtifactWork {
  private active = false;
  private readonly waiting: WaitingPrint[] = [];
  private readonly flights = new Map<string, Promise<unknown>>();

  constructor(private readonly maxQueued = 8, private readonly waitMs = 45_000) {}

  run<T>(tenantId: string, reportRunId: string, operation: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([tenantId, reportRunId]);
    const existing = this.flights.get(key);
    if (existing) return existing as Promise<T>;
    if (this.active && this.waiting.length >= this.maxQueued) {
      return Promise.reject(new ServiceUnavailableException('Report printer queue is full; retry the same run'));
    }
    const result = new Promise<T>((resolve, reject) => {
      const item: WaitingPrint = {
        start: () => {
          this.active = true;
          if (item.timer) clearTimeout(item.timer);
          Promise.resolve().then(operation).then(resolve, reject).then(() => {
            const next = this.waiting.shift();
            if (next) next.start();
            else this.active = false;
          });
        },
      };
      if (!this.active) item.start();
      else {
        item.timer = setTimeout(() => {
          const index = this.waiting.indexOf(item);
          if (index < 0) return;
          this.waiting.splice(index, 1);
          reject(new ServiceUnavailableException('Report printer wait expired; retry the same run'));
        }, this.waitMs);
        this.waiting.push(item);
      }
    });
    this.flights.set(key, result);
    const clear = () => { if (this.flights.get(key) === result) this.flights.delete(key); };
    void result.then(clear, clear);
    return result;
  }
}

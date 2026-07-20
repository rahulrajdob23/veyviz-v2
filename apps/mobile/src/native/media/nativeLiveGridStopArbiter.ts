export class NativeLiveGridStopArbiter {
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly delayMs = 750) {}

  cancel(cameraResourceId: string) {
    const timer = this.pending.get(cameraResourceId);
    if (timer !== undefined) clearTimeout(timer);
    this.pending.delete(cameraResourceId);
  }

  schedule(cameraResourceId: string, stop: () => void | Promise<void>) {
    this.cancel(cameraResourceId);
    const timer = setTimeout(() => {
      if (this.pending.get(cameraResourceId) !== timer) return;
      this.pending.delete(cameraResourceId);
      void stop();
    }, this.delayMs);
    this.pending.set(cameraResourceId, timer);
  }

  cancelAll() {
    this.pending.forEach((timer) => clearTimeout(timer));
    this.pending.clear();
  }

  size() {
    return this.pending.size;
  }
}

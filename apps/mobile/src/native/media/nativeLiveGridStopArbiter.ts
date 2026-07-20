export class NativeLiveGridStopArbiter {
  private readonly owners = new Map<string, string>();
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly delayMs = 750) {}

  claim(cameraResourceId: string, ownerId: string) {
    this.cancelTimer(cameraResourceId);
    this.owners.set(cameraResourceId, ownerId);
  }

  schedule(cameraResourceId: string, ownerId: string, stop: () => void | Promise<void>) {
    if (this.owners.get(cameraResourceId) !== ownerId) return;
    this.cancelTimer(cameraResourceId);
    const timer = setTimeout(() => {
      if (
        this.pending.get(cameraResourceId) !== timer ||
        this.owners.get(cameraResourceId) !== ownerId
      )
        return;
      this.pending.delete(cameraResourceId);
      this.owners.delete(cameraResourceId);
      void stop();
    }, this.delayMs);
    this.pending.set(cameraResourceId, timer);
  }

  cancelAll() {
    this.pending.forEach((timer) => clearTimeout(timer));
    this.pending.clear();
    this.owners.clear();
  }

  size() {
    return this.pending.size;
  }

  private cancelTimer(cameraResourceId: string) {
    const timer = this.pending.get(cameraResourceId);
    if (timer !== undefined) clearTimeout(timer);
    this.pending.delete(cameraResourceId);
  }
}

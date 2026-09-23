import type { MediaOrigin } from './connection-mode';

/** Memory-only hints. Clear on identity, network, or readiness changes. */
export class RecentMediaRoutes {
  private entries = new Map<string, { origin: MediaOrigin; expiresAt: number }>();

  remember(key: string, origin: MediaOrigin, now = Date.now()) {
    if (!key) return;
    this.entries.delete(key);
    if (this.entries.size >= 128) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { origin, expiresAt: now + 300_000 });
  }

  preferred(key: string, now = Date.now()): MediaOrigin | undefined {
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.origin;
  }

  forget(key: string) {
    this.entries.delete(key);
  }
  clear() {
    this.entries.clear();
  }
}

import { traceMobileLiveEvent, type MobileLiveSurface } from './liveTelemetry';

export type LiveLifecycleState =
  | 'idle'
  | 'requesting'
  | 'connecting'
  | 'playing'
  | 'recovering'
  | 'paused'
  | 'offline'
  | 'unavailable';
export type LiveLifecycleStopReason =
  | 'offscreen'
  | 'preview_budget_evicted'
  | 'app_backgrounded'
  | 'peer_disconnected'
  | 'peer_failed'
  | 'lease_renewal_failed'
  | 'stream_token_expired'
  | 'first_frame_timeout'
  | 'network_unavailable'
  | 'camera_source_unavailable'
  | 'permission_denied'
  | 'user_closed'
  | 'navigation_away'
  | 'session_replaced'
  | 'recovery_exhausted';
export type LiveLifecycleCamera = Readonly<{
  resourceId: string;
  cameraId: string;
  agentId: string;
}>;
export type LiveVisibleTarget = Readonly<{
  camera: LiveLifecycleCamera;
  onRemoteStreamUrl: (url: string | undefined) => void;
}>;
export type LivePoolResult = Readonly<{
  ok: boolean;
  error?: Readonly<{ code: string; retryable: boolean }>;
}>;
export interface LivePlaybackPool {
  start(
    camera: LiveLifecycleCamera,
    observer: (url: string | undefined) => void,
  ): Promise<LivePoolResult>;
  stop(camera: LiveLifecycleCamera, reason: LiveLifecycleStopReason): Promise<void>;
  stopAll(reason: LiveLifecycleStopReason): Promise<void>;
}
export type LiveLifecycleSnapshot = Readonly<{
  cameraResourceId: string;
  surface: MobileLiveSurface;
  state: LiveLifecycleState;
  reason?: LiveLifecycleStopReason;
  lifecycleGeneration: number;
}>;
type SelectedTarget = LiveVisibleTarget & { surface: MobileLiveSurface };
type ActiveEntry = { generation: number; target: SelectedTarget };
const PRIORITY: readonly MobileLiveSurface[] = ['fullscreen', 'live_grid', 'dashboard'];
const TERMINAL = new Set<LiveLifecycleStopReason>([
  'permission_denied',
  'camera_source_unavailable',
]);

/** One owner for Dashboard, Live grid and fullscreen visibility and pool lifecycle. */
export class NativeLiveLifecycleCoordinator {
  private readonly desired = new Map<MobileLiveSurface, Map<string, LiveVisibleTarget>>();
  private readonly active = new Map<string, ActiveEntry>();
  private readonly terminal = new Map<string, LiveLifecycleStopReason>();
  private readonly snapshots = new Map<string, LiveLifecycleSnapshot>();
  private readonly listeners = new Set<(snapshot: LiveLifecycleSnapshot) => void>();
  private generation = 0;
  private appActive = true;
  private networkAvailable = true;
  private shutdownTask?: Promise<void>;
  private foregroundTask?: Promise<void>;
  private reconcileTask: Promise<void> = Promise.resolve();
  constructor(
    private readonly options: {
      pool: LivePlaybackPool;
      maxPreviews?: number;
      onState?: (snapshot: LiveLifecycleSnapshot) => void;
      trace?: typeof traceMobileLiveEvent;
    },
  ) {}

  setVisibleCameras(surface: MobileLiveSurface, targets: readonly LiveVisibleTarget[]) {
    const unique = new Map<string, LiveVisibleTarget>();
    for (const target of targets)
      if (target.camera.resourceId.trim() && !unique.has(target.camera.resourceId.trim()))
        unique.set(target.camera.resourceId.trim(), target);
    this.desired.set(surface, unique);
    this.emitTrace('visible_camera_set_computed', {
      lifecycleGeneration: this.generation,
      surface,
      reason: `visible_count:${unique.size}`,
    });
    return this.queueReconcile();
  }
  async handleActivityPause() {
    this.emitTrace('activity_on_pause', { lifecycleGeneration: this.generation });
    await this.background();
  }
  async handleActivityResume() {
    this.emitTrace('activity_on_resume', { lifecycleGeneration: this.generation });
    await this.foreground();
  }
  async handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    if (state === 'active') {
      this.emitTrace('appstate_active', { lifecycleGeneration: this.generation });
      await this.foreground();
    } else {
      this.emitTrace('appstate_background', {
        lifecycleGeneration: this.generation,
        reason: 'app_backgrounded',
      });
      await this.background();
    }
  }
  async setNetworkAvailable(available: boolean) {
    if (this.networkAvailable === available) return;
    this.networkAvailable = available;
    this.generation += 1;
    if (!available) {
      for (const entry of Array.from(this.active.values()))
        this.publish(entry.target, 'offline', 'network_unavailable');
      await this.shutdownPool('network_unavailable');
      return;
    }
    await this.recoverVisible('network_unavailable');
  }
  async retry(cameraResourceId?: string) {
    if (cameraResourceId) this.terminal.delete(cameraResourceId);
    else this.terminal.clear();
    await this.recoverVisible('user_closed');
  }
  handlePlaybackState(
    cameraResourceId: string,
    state: LiveLifecycleState,
    reason?: LiveLifecycleStopReason,
  ) {
    const entry = this.active.get(cameraResourceId);
    if (!entry) return;
    if (reason && TERMINAL.has(reason)) this.terminal.set(cameraResourceId, reason);
    this.publish(entry.target, state, reason);
  }
  async shutdown(reason: 'user_closed' | 'navigation_away' = 'navigation_away') {
    this.appActive = false;
    this.generation += 1;
    await this.shutdownPool(reason);
  }
  snapshot(cameraResourceId: string) {
    return this.snapshots.get(cameraResourceId);
  }
  subscribe(listener: (snapshot: LiveLifecycleSnapshot) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  activeCount() {
    return this.active.size;
  }

  private async background() {
    if (!this.appActive) return this.shutdownTask;
    this.appActive = false;
    this.generation += 1;
    for (const entry of Array.from(this.active.values()))
      this.publish(entry.target, 'paused', 'app_backgrounded');
    await this.shutdownPool('app_backgrounded');
  }
  private foreground() {
    if (this.appActive && !this.shutdownTask) return this.queueReconcile();
    if (this.foregroundTask) return this.foregroundTask;
    const task = (async () => {
      await this.shutdownTask;
      this.appActive = true;
      if (this.networkAvailable) await this.recoverVisible('app_backgrounded');
    })().finally(() => {
      if (this.foregroundTask === task) this.foregroundTask = undefined;
    });
    this.foregroundTask = task;
    return task;
  }
  private async shutdownPool(reason: LiveLifecycleStopReason) {
    if (this.shutdownTask) return this.shutdownTask;
    const generation = this.generation;
    this.emitTrace('live_shutdown_started', { lifecycleGeneration: generation, reason });
    const task = this.options.pool
      .stopAll(reason)
      .then(() => {
        this.active.clear();
        this.emitTrace('live_shutdown_completed', { lifecycleGeneration: generation, reason });
      })
      .finally(() => {
        if (this.shutdownTask === task) this.shutdownTask = undefined;
      });
    this.shutdownTask = task;
    return task;
  }
  private async recoverVisible(reason: LiveLifecycleStopReason) {
    this.emitTrace('recovery_started', { lifecycleGeneration: this.generation, reason });
    await this.queueReconcile();
    const blockedEntry = this.selectedTargets().find(([key]) => {
      const state = this.snapshots.get(key)?.state;
      return this.terminal.has(key) || state === 'offline' || state === 'unavailable';
    });
    const blockedReason = blockedEntry
      ? (this.terminal.get(blockedEntry[0]) ?? this.snapshots.get(blockedEntry[0])?.reason)
      : undefined;
    this.emitTrace(blockedReason ? 'recovery_failed' : 'recovery_succeeded', {
      lifecycleGeneration: this.generation,
      reason: blockedReason ?? reason,
    });
  }
  private queueReconcile() {
    const task = this.reconcileTask.then(() => this.reconcile());
    this.reconcileTask = task.catch(() => undefined);
    return task;
  }
  private async reconcile() {
    if (!this.appActive || !this.networkAvailable) return;
    if (this.shutdownTask) await this.shutdownTask;
    const selected = this.selectedTargets();
    const selectedKeys = new Set(selected.map(([key]) => key));
    const desiredKeys = new Set(
      Array.from(this.desired.values()).flatMap((targets) => Array.from(targets.keys())),
    );
    for (const [key, entry] of Array.from(this.active.entries())) {
      if (selectedKeys.has(key)) continue;
      this.generation += 1;
      this.active.delete(key);
      const reason = desiredKeys.has(key) ? 'preview_budget_evicted' : 'offscreen';
      await this.options.pool.stop(entry.target.camera, reason);
      this.publish(entry.target, 'paused', reason);
      this.emitTrace('preview_stopped', this.traceContext(entry.target, reason));
    }
    for (const [key, target] of selected) {
      const existing = this.active.get(key);
      if (existing) {
        existing.target = target;
        continue;
      }
      if (this.terminal.has(key)) continue;
      const startGeneration = ++this.generation;
      const entry = { generation: startGeneration, target };
      this.active.set(key, entry);
      this.publish(target, 'requesting');
      const result = await this.options.pool.start(target.camera, (url) => {
        const current = this.active.get(key);
        if (current !== entry || current.generation !== startGeneration) return;
        current.target.onRemoteStreamUrl(url);
      });
      if (this.active.get(key) !== entry || entry.generation !== startGeneration) continue;
      if (!result.ok) {
        this.active.delete(key);
        target.onRemoteStreamUrl(undefined);
        const reason = classify(result);
        if (TERMINAL.has(reason)) this.terminal.set(key, reason);
        this.publish(target, this.networkAvailable ? 'unavailable' : 'offline', reason);
      }
    }
  }
  private selectedTargets(): Array<[string, SelectedTarget]> {
    const selected = new Map<string, SelectedTarget>();
    for (const surface of PRIORITY)
      for (const [key, target] of Array.from(this.desired.get(surface)?.entries() ?? []))
        if (!selected.has(key)) selected.set(key, { ...target, surface });
    return Array.from(selected.entries()).slice(
      0,
      Math.max(1, Math.min(5, this.options.maxPreviews ?? 5)),
    );
  }
  private publish(
    target: SelectedTarget,
    state: LiveLifecycleState,
    reason?: LiveLifecycleStopReason,
  ) {
    const snapshot = {
      cameraResourceId: target.camera.resourceId,
      surface: target.surface,
      state,
      reason,
      lifecycleGeneration: this.generation,
    } as const;
    this.snapshots.set(target.camera.resourceId, snapshot);
    this.options.onState?.(snapshot);
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(snapshot);
      } catch {
        // A detached native surface cannot break the shared lifecycle owner.
      }
    }
  }
  private traceContext(target: SelectedTarget, reason?: string) {
    return {
      lifecycleGeneration: this.generation,
      cameraResourceId: target.camera.resourceId,
      cameraId: target.camera.cameraId,
      agentId: target.camera.agentId,
      surface: target.surface,
      attemptId: `live-${this.generation}-${target.camera.resourceId}`,
      reason,
    } as const;
  }
  private emitTrace(
    event: Parameters<typeof traceMobileLiveEvent>[0],
    context: Parameters<typeof traceMobileLiveEvent>[1],
  ) {
    (this.options.trace ?? traceMobileLiveEvent)(event, context);
  }
}
function classify(result: LivePoolResult): LiveLifecycleStopReason {
  const code = result.error?.code.toUpperCase() ?? '';
  if (code.includes('DENIED') || code.includes('FORBIDDEN') || code.includes('PERMISSION'))
    return 'permission_denied';
  if (code.includes('NETWORK') || result.error?.retryable) return 'network_unavailable';
  return 'camera_source_unavailable';
}

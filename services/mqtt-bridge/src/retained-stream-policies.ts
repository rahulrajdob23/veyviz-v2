type RetainedPolicy = { tenantId: string; topic: string; payload: string; version: number };

export class RetainedStreamPolicies {
  private readonly policies = new Map<string, RetainedPolicy>();
  private readonly topicKeys = new Map<string, string>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly publishMqtt: (policy: RetainedPolicy) => Promise<void>) {}

  get size() {
    return this.policies.size;
  }

  async publish(policy: RetainedPolicy, cameraRecordId?: string): Promise<void> {
    const key = JSON.stringify([policy.tenantId, cameraRecordId ?? null, cameraRecordId ? null : policy.topic]);
    await this.ordered(policy.tenantId, async () => {
      const previous = this.policies.get(key);
      if (previous && previous.version > policy.version) return;
      await this.publishMqtt(policy);
      const replacedKey = this.topicKeys.get(policy.topic);
      if (replacedKey && replacedKey !== key) this.policies.delete(replacedKey);
      // The same authoritative camera can move to a new MQTT route.
      if (previous && previous.topic !== policy.topic) this.topicKeys.delete(previous.topic);
      this.policies.set(key, policy);
      this.topicKeys.set(policy.topic, key);
    });
  }

  async replay() {
    const result = { published: 0, skipped: 0, failed: 0 };
    for (const [key, policy] of [...this.policies]) {
      try {
        await this.ordered(policy.tenantId, async () => {
          if (this.policies.get(key) !== policy) {
            result.skipped++;
            return;
          }
          await this.publishMqtt(policy);
          result.published++;
        });
      } catch {
        result.failed++;
      }
    }
    return result;
  }

  private async ordered(tenantId: string, operation: () => Promise<void>) {
    const previous = this.pending.get(tenantId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.pending.set(tenantId, current);
    try {
      await current;
    } finally {
      if (this.pending.get(tenantId) === current) this.pending.delete(tenantId);
    }
  }
}

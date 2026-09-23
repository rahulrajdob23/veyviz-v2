import type { IClientOptions } from 'mqtt';
// This service owns connect/retry subscription readiness. mqtt.js auto-resubscribe
// caches topics and short-circuits a duplicate subscribe with [] (no broker SUBACK).
export const BRIDGE_SUBSCRIPTION_OPTIONS: Pick<IClientOptions, 'resubscribe'> = {
  resubscribe: false,
};
export function bridgeSubscriptionResult(
  requested: readonly string[],
  granted: readonly { topic: string; qos: number }[] | undefined,
) {
  const normalizedGranted = (granted ?? []).map(({ topic, qos }) => ({ topic, qos }));
  const accepted = new Set(
    normalizedGranted.filter((entry) => [0, 1, 2].includes(entry.qos)).map((entry) => entry.topic),
  );
  const rejectedTopics = normalizedGranted
    .filter((entry) => ![0, 1, 2].includes(entry.qos))
    .map((entry) => entry.topic);
  const missingTopics = requested.filter((topic) => !accepted.has(topic));
  return {
    normalizedGranted,
    rejectedTopics,
    missingTopics,
    ready: requested.length > 0 && rejectedTopics.length === 0 && missingTopics.length === 0,
  };
}

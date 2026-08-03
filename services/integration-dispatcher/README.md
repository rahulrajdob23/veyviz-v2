# integration-dispatcher

Polls the watchlist Redis stream and the topology outbox and POSTs each event to the customer
webhook configured for that subscription. Subscription config is owned by device-identity and read
over RPC; delivery progress and failure state are owned by this service in its own Mongo database.

## Health endpoints

Three different questions, three different answers. They must not be conflated.

| Path      | Question                    | 200 when                                                              |
| --------- | --------------------------- | --------------------------------------------------------------------- |
| `/livez`  | Is this process working?    | the poll loop is still turning                                        |
| `/readyz` | Can this process serve?     | live, plus one subscription config loaded and one full poll completed |
| `/`       | both, for the current chart | `live && ready`                                                       |

The response body carries `live`, `ready`, `notReadyReason`, `stalledForMs` and the full status
record, whichever path was asked.

**A customer's webhook being down is none of these.** `markFailure` sets `status.healthy = false`
for every failed delivery, including a POST to a customer's endpoint that timed out or answered 500. `status.healthy` is reported in the body as a delivery signal for operators and alerting, and
it never decides an HTTP status code. Restarting this pod cannot fix a customer's server, and it
stops deliveries for every other customer while we boot.

`INTEGRATION_DISPATCHER_LIVENESS_STALL_MS` sets the stall threshold, defaulting to
`max(pollMs * 20, 300000)`.

## Pending Helm change

`deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml` currently points **both** probes
at `/` (search for `name: integration-dispatcher`, around lines 8222 and 8232). With both on one
path, readiness cannot be honest during boot without liveness killing the pod. Split them:

```yaml
livenessProbe:
  httpGet:
    path: /livez # was: /
    port: http
  initialDelaySeconds: 15
  periodSeconds: 20
readinessProbe:
  httpGet:
    path: /readyz # was: /
    port: http
  initialDelaySeconds: 5
  periodSeconds: 10
```

Nothing else changes: same port, same thresholds. `/` keeps answering `live && ready` so the two
files can land in either order.

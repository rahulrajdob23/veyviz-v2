# Direct AI reader

Version 0.1.0. This helper maintains one authorized camera session and exposes
`rtsp://ai:<generated-password>@127.0.0.1:8554/ai` to the AI application.
MediaMTX pulls and forwards the original encoded video without transcoding.
Authorization renews every 54–60 seconds without reopening RTSP. Failed renewal
never extends the applied five-minute lease. A broken upstream obtains a fresh
session/admission after ten seconds; there is no cloud fallback.

Requires Python 3.12+, OpenSSL, and MediaMTX 1.15.5 or compatible 1.18.1. Run
`python -m unittest discover -s tools/ai-reader` for focused checks. Pin the built
container by digest before deployment; the Dockerfile is a build input, not a
released or signed artifact.

Store a mode-0600 config outside the repository:

```json
{
  "ingestOrigin": "https://ingest-staging.veyviz.com",
  "tenantId": "assigned-tenant",
  "clientId": "registered-ai-client",
  "agentId": "assigned-connector",
  "cameraId": "assigned-camera",
  "stateDirectory": "/var/lib/veyviz-ai-reader"
}
```

1. An administrator registers the AI service client with the required stream and
   self-certificate-rotation permissions and camera scope, enables AI HD/direct
   on the camera, and includes this client in the allowed-client policy.
2. Pass the enrollment token through `VEYVIZ_BOOTSTRAP_TOKEN` from the operator's
   secret store. Run `python reader.py enroll --config /secure/reader.json` then
   remove the variable. The helper generates its private key locally. Server TLS
   trust uses system roots, or an explicitly configured `serverCaFile`.
3. Run `python reader.py run --config /secure/reader.json` under a supervised
   Linux service. Certificate rotation occurs within a day of expiry. The AI
   application reads the generated `local-credentials.json` through a restricted
   secret mount and opens the stable RTSP URL once.

Enrollment establishes identity, not network membership. The AI host must route
to the connector's advertised private RTSP listener. For Tailscale, the network
administrator enrolls both machines in the approved tailnet and grants only the
AI-host tag access to the connector tag on its configured RTSP port. Do not grant
tailnet-wide access. An existing secured routed private network is also supported.

Network administrators can merge `tailscale-grants.example.json` into their
existing tailnet policy after changing the tenant-specific tags and replacing
example TCP port 8554 with the connector's configured direct-listener port.
Assign the AI tag only to authorized AI hosts and the connector tag only to that
tenant's connectors. Review existing broad grants: this narrow rule does not
remove access granted elsewhere. This template is not applied by the installer.
Veyviz certificate enrollment never enrolls a host into Tailscale. Syntax follows
[Tailscale grants](https://tailscale.com/docs/features/access-control/grants).

Check identity, camera authorization, private TCP reachability, listener readiness,
and decoded frames separately. A successful session API response cannot prove
that this host can reach or decode the stream.

Default binding is loopback. For containers, place helper and AI process in the
same network namespace, or explicitly set `bind` to the helper's isolated
container interface and use a private container network with **no published
ports**. Do not expose local RTSP or the loopback MediaMTX API publicly. Mount the
state directory only into this helper; expose only local credentials to the AI
application. Source tickets are kept in a mode-0600 temporary MediaMTX config;
subprocess logs are suppressed to avoid URL/token leakage.

Stop the helper before downgrade. Keep its protected identity/state volume and
the previous digest. An incompatible downgrade requires disabling direct AI or
an explicit authorized policy change to Cloud first. No physical AI-host,
two-hour continuity, or staging acceptance is implied by the local tests.

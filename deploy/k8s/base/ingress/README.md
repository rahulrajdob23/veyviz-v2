# Ingress Base Scaffold

Placeholder ingress surface profiles for the Kubernetes migration.

Surfaces:

- `public-https`: browser control plane, browser APIs, OIDC, websocket, WHEP,
  connector bootstrap, and optional public-mTLS machine HTTPS hosts.
- `private-machine-media`: private connector control, RTSP publish, RTSP machine
  reads, and MQTT/device control.

Rules preserved here:

- one static external IP can be used only as a premium HTTPS control-plane
  option
- RTSP publish, raw MQTT, Redis, databases, and internal service ports are not
  public defaults
- TURN, VPN endpoint IPs, and outbound egress IPs are separate decisions

These files intentionally avoid Gateway API, Ingress, Service, VPN, firewall, or
Tailscale resources until those implementation choices are frozen.

# Connectivity Base Scaffold

Placeholder profiles for tenant connectivity modes.

Scope:

- describe allowed modes for shared tier and premium-cell
- preserve private machine, RTSP, MQTT, and media defaults
- keep Redis and databases internal
- avoid real Tailscale, VPN, Gateway API, or firewall implementation

Modes:

- `tailscale`: default private connector path for shared tier and premium-cell
- `customer-vpn`: premium-cell private network path
- `dual`: premium-cell Tailscale plus customer VPN transition or fallback path
- `public-mtls`: constrained public HTTPS machine API path

These files are source scaffolds for a later renderer/controller. They are not
Kubernetes CRDs yet and should not be applied to a cluster as-is.

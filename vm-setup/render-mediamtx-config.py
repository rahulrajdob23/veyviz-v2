#!/usr/bin/env python3
from __future__ import annotations

import re
import sys
from pathlib import Path

VALID_WEBRTC_MEDIA_MODES = {"turn_only", "direct_udp", "hybrid"}


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip()
    return values


def split_hosts(value: str) -> list[str]:
    return [part.strip() for part in re.split(r"[\s,]+", value) if part.strip()]


def ordered_unique(values: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result


def env_flag(env: dict[str, str], key: str, default: str = "") -> str:
    return env.get(key, default).strip()


def quote_yaml(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def render_ice_servers(env: dict[str, str], media_mode: str) -> str:
    if media_mode == "direct_udp":
        return "webrtcICEServers2: []"

    turn_urls = split_hosts(env_flag(env, "ICE_TURNS"))
    turn_user = env_flag(env, "TURN_USER")
    turn_pass = env_flag(env, "TURN_PASS")
    if not turn_urls:
        raise ValueError(
            "ICE_TURNS is required when WEBRTC_MEDIA_MODE is turn_only or hybrid"
        )
    if not turn_user or not turn_pass:
        raise ValueError(
            "TURN_USER and TURN_PASS are required when WEBRTC_MEDIA_MODE is turn_only or hybrid"
        )

    lines = ["webrtcICEServers2:"]
    for turn_url in turn_urls:
        lines.extend(
            [
                f"  - url: {quote_yaml(turn_url)}",
                f"    username: {quote_yaml(turn_user)}",
                f"    password: {quote_yaml(turn_pass)}",
            ]
        )
    return "\n".join(lines)


def render(env: dict[str, str]) -> str:
    app_host = env.get("APP_HOST", "").strip()
    if not app_host:
        raise ValueError("APP_HOST is required to render MediaMTX config")

    media_mode = env_flag(env, "WEBRTC_MEDIA_MODE", "turn_only").lower()
    if media_mode not in VALID_WEBRTC_MEDIA_MODES:
        raise ValueError(
            "WEBRTC_MEDIA_MODE must be one of: "
            + ", ".join(sorted(VALID_WEBRTC_MEDIA_MODES))
        )
    udp_port = env_flag(env, "MEDIA_MTX_WEBRTC_UDP_PORT", "8000") or "8000"
    if not re.fullmatch(r"[1-9][0-9]{0,4}", udp_port) or int(udp_port) > 65535:
        raise ValueError("MEDIA_MTX_WEBRTC_UDP_PORT must be a TCP/UDP port number")
    local_udp_address = f":{udp_port}" if media_mode in {"direct_udp", "hybrid"} else ""
    ice_servers = render_ice_servers(env, media_mode)
    external_host = env.get("MEDIA_MTX_WEBRTC_EXTERNAL_HOST", "").strip() or app_host
    turn_external_ip = env.get("TURN_EXTERNAL_IP", "").strip()
    configured_hosts = split_hosts(env.get("MEDIA_MTX_WEBRTC_ADDITIONAL_HOSTS", ""))
    additional_hosts = ordered_unique(
        [
            "127.0.0.1",
            "hub.localtest.me",
            external_host,
            turn_external_ip,
            *configured_hosts,
        ]
    )
    additional_hosts = [host for host in additional_hosts if host]

    host_lines = "\n".join(f"  - '{host}'" for host in additional_hosts)
    return f"""logLevel: info
logDestinations: [stdout]

protocols: [tcp]
rtspAddress: :8554
hlsAddress: :8888
webrtc: yes
webrtcAddress: :8889
webrtcEncryption: yes
webrtcServerKey: /run/webrtc-pki/mediamtx-webrtc.key
webrtcServerCert: /run/webrtc-pki/mediamtx-webrtc.crt
webrtcAllowOrigin: 'https://{app_host}'
webrtcLocalUDPAddress: {quote_yaml(local_udp_address)}
webrtcLocalTCPAddress: ''
webrtcHandshakeTimeout: 10s
webrtcTrackGatherTimeout: 2s
{ice_servers}
webrtcAdditionalHosts:
{host_lines}

authMethod: http
authHTTPAddress: https://api-gateway-core:3443/api/internal/rtsp-auth/mediamtx
authHTTPExclude:
  - action: api
  - action: metrics
  - action: pprof

pathDefaults:
  source: publisher
  overridePublisher: yes

api: yes
apiAddress: :9997
apiEncryption: yes
apiServerKey: /run/internal-http-pki/mediamtx.key
apiServerCert: /run/internal-http-pki/mediamtx.crt

paths:
  all_others:
"""


def render_file(env_path: Path, output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(render(read_env(env_path)), encoding="utf-8")


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(
            "usage: render-mediamtx-config.py <runtime-env-file> <output-yml>",
            file=sys.stderr,
        )
        return 2
    try:
        render_file(Path(argv[1]), Path(argv[2]))
    except Exception as error:
        print(f"Failed to render MediaMTX config: {error}", file=sys.stderr)
        return 1
    print(f"Rendered MediaMTX config: {argv[2]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))

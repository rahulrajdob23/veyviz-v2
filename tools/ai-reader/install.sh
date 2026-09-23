#!/bin/sh
set -eu
# This installer only installs the helper. Enrollment and host networking are separate.
[ "$(id -u)" = 0 ] || { echo 'Run as root'; exit 1; }
command -v python3 >/dev/null
command -v openssl >/dev/null
command -v mediamtx >/dev/null
VERSION=0.1.0
SOURCE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST="/opt/veyviz-ai-reader/$VERSION"
getent passwd veyviz-ai-reader >/dev/null || useradd --system --home /var/lib/veyviz-ai-reader --shell /usr/sbin/nologin veyviz-ai-reader
install -d -m 0755 "$DEST"
install -m 0755 "$SOURCE/reader.py" "$DEST/reader.py"
install -d -m 0700 -o veyviz-ai-reader -g veyviz-ai-reader /var/lib/veyviz-ai-reader /etc/veyviz-ai-reader
cat > /etc/systemd/system/veyviz-ai-reader.service <<EOF
[Unit]
Description=Veyviz direct AI reader $VERSION
After=network-online.target
Wants=network-online.target
[Service]
User=veyviz-ai-reader
Group=veyviz-ai-reader
ExecStart=$(command -v python3) $DEST/reader.py run --config /etc/veyviz-ai-reader/config.json
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/veyviz-ai-reader
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
echo 'Installed 0.1.0. Configure/enroll as veyviz-ai-reader, then enable --now veyviz-ai-reader.'

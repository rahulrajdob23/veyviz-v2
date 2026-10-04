"""Fixture launcher for unchanged native connector courier; secrets arrive on stdin."""
import json
import logging
import sys
import threading
from types import SimpleNamespace


def main():
    setup = json.loads(sys.stdin.readline())
    sys.path.insert(0, setup["connectorSource"])
    from connector_enterprise.ai_wakeup import Association, AiWakeRelay, RelayManifest, LoopbackSender
    from connector_enterprise.mqtt_runtime import mqtt_connect

    current = Association.parse(setup["association"])
    manifest = RelayManifest.parse(setup["manifest"])
    assert manifest.association == current
    stop = threading.Event()
    relay = AiWakeRelay(lambda: current, LoopbackSender(manifest, bytes.fromhex(setup["relayKeyHex"])), stop)
    settings = SimpleNamespace(mqtt_uri=setup["brokerUri"], mqtt_tls_enabled=True,
        mqtt_mtls_required=True, mqtt_tls_insecure_skip_verify=False,
        mqtt_tls_ca_cert_file=setup["serverCaPath"], mqtt_tls_client_cert_file=setup["connectorCertPath"],
        mqtt_tls_client_key_file=setup["connectorKeyPath"], mqtt_address_family="system")
    logger = logging.getLogger("owned-ai-courier")
    logger.addHandler(logging.NullHandler())
    logger.propagate = False
    def emit(kind):
        print(json.dumps({"kind": kind, "status": relay.status()}), flush=True)
    def connected(client, userdata, flags, rc, properties=None):
        relay.connected(client, rc)
        emit("connected")
    def subscribed(client, userdata, mid, qos, properties=None):
        relay.subscribed(mid, qos)
        emit("subscribed")
    def message(client, userdata, incoming):
        relay.message(incoming)
        emit("message_processed")
    def disconnected(client, userdata, rc, properties=None):
        relay.disconnected()
        emit("disconnected")
    client = mqtt_connect(settings, logger, on_connect=connected, on_disconnect=disconnected,
        on_message=message, on_subscribe=subscribed)
    relay.start()
    try:
        for line in sys.stdin:
            command = json.loads(line)
            if command["operation"] == "rotate":
                current = Association.parse(command["association"])
                # Native app creates its registered relays from current local provisioning;
                # this controlled input changes that provisioning, never a grant response.
                emit("rotated")
            elif command["operation"] == "status":
                emit("status")
            elif command["operation"] == "stop":
                break
            else:
                raise ValueError("unsupported fixture command")
    finally:
        stop.set()
        relay.pending.set()
        if relay.thread:
            relay.thread.join(timeout=2)
        client.disconnect()
        client.loop_stop()
        emit("closed")


if __name__ == "__main__":
    main()

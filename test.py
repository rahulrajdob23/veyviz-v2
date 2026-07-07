#!/usr/bin/env python3
import asyncio
import json
import os
import signal
import time
from typing import Dict

import paho.mqtt.client as mqtt
from paho.mqtt.packettypes import PacketTypes
from paho.mqtt.properties import Properties

from aiortc import RTCPeerConnection, RTCSessionDescription, RTCIceCandidate
from aiortc.contrib.media import MediaStreamTrack
import av
import numpy as np

AGENT_ID = os.getenv("AGENT_ID", "").strip()
MQTT_URL = os.getenv("MQTT_URL", "mqtt://localhost:1883")
MQTT_USERNAME = os.getenv("MQTT_USERNAME")
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD")

# ICE
def parse_csv(name: str):
    v = os.getenv(name, "")
    return [s.strip() for s in v.split(",") if s.strip()]

ICE_STUNS = parse_csv("ICE_STUNS")  # e.g. stun:stun.l.google.com:19302
ICE_TURNS = parse_csv("ICE_TURNS")  # e.g. turn:host:3478?transport=udp
TURN_USER = os.getenv("TURN_USER", "")
TURN_PASS = os.getenv("TURN_PASS", "")

if not AGENT_ID:
    raise SystemExit("AGENT_ID env var is required")

# Simple synthetic video track
class TestPatternTrack(MediaStreamTrack):
    kind = "video"
    def __init__(self, width=1280, height=720, fps=25):
        super().__init__()
        self.width = width
        self.height = height
        self.fps = fps
        self._pts = 0
        self._ts = 1 / fps
        self._frame_idx = 0

    async def recv(self):
        await asyncio.sleep(self._ts)
        img = np.zeros((self.height, self.width, 3), dtype=np.uint8)
        # moving gradient bar
        x = (self._frame_idx * 8) % self.width
        img[:, x : min(x + 60, self.width), :] = (0, 255, 180)
        # text-ish line
        img[40:60, 40:600, :] = (40, 40, 200)
        frame = av.VideoFrame.from_ndarray(img, format="bgr24")
        frame.pts = None
        self._frame_idx += 1
        return frame

def ice_servers():
    servers = []
    if ICE_STUNS:
        servers.append({"urls": ICE_STUNS})
    if ICE_TURNS:
        servers.append({"urls": ICE_TURNS, "username": TURN_USER, "credential": TURN_PASS})
    return servers

# Track sessions: sessionId -> RTCPeerConnection
sessions: Dict[str, RTCPeerConnection] = {}

def mqtt_props() -> Properties:
    p = Properties(PacketTypes.PUBLISH)
    p.UserProperty = [("ts", str(int(time.time() * 1000)))]
    return p

def parse_mqtt_url(url: str):
    # mqtt://host:port or mqtts://...
    from urllib.parse import urlparse
    u = urlparse(url)
    host = u.hostname or "localhost"
    port = u.port or (8883 if u.scheme == "mqtts" else 1883)
    tls = u.scheme == "mqtts"
    return host, port, tls

async def create_pc(session_id: str):
    pc = RTCPeerConnection({"iceServers": ice_servers()})
    # Add one video sender
    pc.addTrack(TestPatternTrack())

    async def on_ice_candidate(candidate):
        # candidate is RTCIceCandidate or None (end-of-candidates)
        topic = f"agents/{AGENT_ID}/webrtc/ice/from-agent"
        payload = {
            "cameraId": sessions_meta[session_id]["cameraId"],
            "sessionId": session_id,
            "candidate": candidate.to_sdp() if candidate else None,
        }
        # We'll publish real JSON candidate; wrangle to standard shape
        # aiortc uses to_sdp(), but we can rebuild RTCIceCandidateInit by parsing candidate.sdpMid/sdpMLineIndex
        # Instead, leverage candidate.__dict__ when present:
        if candidate and hasattr(candidate, "toJSON"):
            payload["candidate"] = candidate.toJSON()
        mqtt_client.publish(topic, json.dumps(payload), qos=1, retain=False, properties=mqtt_props())

    @pc.on("icecandidate")
    def _on_icecandidate(event):
        # event.candidate is aiortc.candidate.Candidate or None
        c = event.candidate
        if c is None:
            asyncio.ensure_future(on_ice_candidate(None))
        else:
            # Compose an RTCIceCandidateInit
            init = {
                "candidate": c.to_sdp(),
                "sdpMid": "video",
                "sdpMLineIndex": 0,
            }
            # aiortc consumer on the other side tolerates typical shapes
            payload = {
                "cameraId": sessions_meta[session_id]["cameraId"],
                "sessionId": session_id,
                "candidate": init,
            }
            mqtt_client.publish(
                f"agents/{AGENT_ID}/webrtc/ice/from-agent",
                json.dumps(payload),
                qos=1,
                retain=False,
                properties=mqtt_props(),
            )

    @pc.on("connectionstatechange")
    def _on_state():
        st = pc.connectionState
        print(f"[pc {session_id}] state: {st}")
        if st in ("failed", "closed", "disconnected"):
            asyncio.ensure_future(close_session(session_id))

    sessions[session_id] = pc
    return pc

sessions_meta: Dict[str, Dict] = {}

async def handle_offer(camera_id: str, session_id: str, sdp: str):
    pc = sessions.get(session_id)
    if not pc:
        pc = await create_pc(session_id)
    sessions_meta[session_id] = {"cameraId": camera_id}
    await pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="offer"))
    answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)

    topic = f"agents/{AGENT_ID}/webrtc/answer"
    payload = {
        "cameraId": camera_id,
        "sessionId": session_id,
        "sdp": pc.localDescription.sdp,
    }
    mqtt_client.publish(topic, json.dumps(payload), qos=1, retain=False, properties=mqtt_props())

async def handle_ice_from_hub(camera_id: str, session_id: str, candidate_json):
    pc = sessions.get(session_id)
    if not pc:
        # not started yet; ignore until offer arrives
        return
    try:
        if candidate_json is None:
            await pc.addIceCandidate(None)
            return
        # Accept either full RTCIceCandidateInit or to_sdp() style string
        if isinstance(candidate_json, str):
            # Best-effort: aiortc expects dict init; skip if string-only
            return
        cand = RTCIceCandidate(
            sdpMid=candidate_json.get("sdpMid", "video"),
            sdpMLineIndex=int(candidate_json.get("sdpMLineIndex", 0)),
            candidate=candidate_json.get("candidate", ""),
        )
        await pc.addIceCandidate(cand)
    except Exception as e:
        print(f"[pc {session_id}] addIceCandidate error: {e}")

async def close_session(session_id: str):
    pc = sessions.pop(session_id, None)
    if pc:
        try:
            await pc.close()
        except Exception:
            pass
    sessions_meta.pop(session_id, None)

# MQTT wiring
host, port, use_tls = parse_mqtt_url(MQTT_URL)
mqtt_client = mqtt.Client(client_id=f"agent-{AGENT_ID}", protocol=mqtt.MQTTv5)
if MQTT_USERNAME:
    mqtt_client.username_pw_set(MQTT_USERNAME, MQTT_PASSWORD)
if use_tls:
    mqtt_client.tls_set()

loop = asyncio.get_event_loop()

def on_connect(_c, _u, _f, rc, _p=None):
    print(f"[mqtt] connected rc={rc}")
    base = f"agents/{AGENT_ID}"
    mqtt_client.subscribe(f"{base}/webrtc/offer", qos=1)
    mqtt_client.subscribe(f"{base}/webrtc/ice/from-hub", qos=1)

def on_message(_c, _u, msg: mqtt.MQTTMessage):
    try:
        data = json.loads(msg.payload.decode("utf-8"))
    except Exception:
        return
    topic = msg.topic
    if topic.endswith("/webrtc/offer"):
        camera_id = data.get("cameraId")
        session_id = data.get("sessionId")
        sdp = data.get("sdp", "")
        if camera_id and session_id and sdp:
            loop.call_soon_threadsafe(lambda: asyncio.create_task(handle_offer(camera_id, session_id, sdp)))
    elif topic.endswith("/webrtc/ice/from-hub"):
        camera_id = data.get("cameraId")
        session_id = data.get("sessionId")
        cand = data.get("candidate")
        if camera_id and session_id:
            loop.call_soon_threadsafe(lambda: asyncio.create_task(handle_ice_from_hub(camera_id, session_id, cand)))

mqtt_client.on_connect = on_connect
mqtt_client.on_message = on_message

def main():
    mqtt_client.connect(host, port, keepalive=30)
    mqtt_client.loop_start()
    stop = asyncio.Event()

    def _sig(*_):
        stop.set()
    signal.signal(signal.SIGINT, _sig)
    signal.signal(signal.SIGTERM, _sig)

    loop.run_until_complete(stop.wait())
    mqtt_client.loop_stop()
    for sid in list(sessions.keys()):
        loop.run_until_complete(close_session(sid))

if __name__ == "__main__":
    main()

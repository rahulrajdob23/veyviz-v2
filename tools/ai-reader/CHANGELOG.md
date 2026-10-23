# Changelog

## 0.2.0

- One shared media server and service-client identity for a camera list.
- Independent camera authorization, renewal, reconnect and path removal.
- Private authenticated management API with configurable loopback port.
- Serialized certificate rotation and safe certificate loading across workers.
- Legacy single-camera config retains `/ai`; camera-list config uses named paths.
- Added configuration validation, isolation tests and real-media isolation proof.
- Windows/Linux/container setup and upgrade/rollback instructions.

## 0.1.0

- Single-camera direct AI reader, local protected RTSP, enrollment and renewal.

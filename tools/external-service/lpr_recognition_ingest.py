#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from service_ingest_common import json_request


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description='Send an external-service LPR recognition to the live Veyviz Hub ingest-api.',
    )
    parser.add_argument(
        '--ingest-url',
        default='https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions',
        help='Live LPR recognition ingest endpoint.',
    )
    parser.add_argument(
        '--material-dir',
        default='service-client-material',
        help='Directory containing service-client.crt, service-client.key, and service-client-ca.pem.',
    )
    parser.add_argument('--client-cert', help='Path to service-client.crt')
    parser.add_argument('--client-key', help='Path to service-client.key')
    parser.add_argument('--ca-cert', help='Path to service-client-ca.pem')
    parser.add_argument('--camera-id', default='Gate-cam-01')
    parser.add_argument('--camera-name', default='Gate Cam 01')
    parser.add_argument('--agent-id', default='full_screen_cinemas_ground')
    parser.add_argument('--agent-name', default='Ground Floor')
    parser.add_argument('--zone-id')
    parser.add_argument('--zone-name')
    parser.add_argument('--plate-text', default='ZZLPR192150')
    parser.add_argument('--plate-confidence', type=float, default=0.982)
    parser.add_argument(
        '--snapshot-url',
        default='https://hub.veyviz.com/pwa-512x512.png',
        help='Stable public URL for a visible product smoke test.',
    )
    parser.add_argument('--snapshot-bucket')
    parser.add_argument('--snapshot-object-key')
    parser.add_argument('--recording-url')
    parser.add_argument('--recording-bucket')
    parser.add_argument('--recording-object-key')
    parser.add_argument('--recording-duration-seconds', type=float)
    parser.add_argument('--recording-mime-type')
    parser.add_argument(
        '--bbox',
        default=None,
        help='Comma-separated bbox values in x,y,width,height normalized format.',
    )
    parser.add_argument(
        '--timestamp-ms',
        type=int,
        help='Epoch milliseconds. Defaults to the current time.',
    )
    parser.add_argument(
        '--output',
        default='lpr_recognition_ingest_result.json',
        help='Where to save the request and response JSON.',
    )
    return parser.parse_args()


def parse_bbox(value: str | None) -> list[float] | None:
    if value is None:
        return None
    parts = [part.strip() for part in value.split(',') if part.strip()]
    if len(parts) != 4:
        raise SystemExit('--bbox must contain exactly four comma-separated numbers')
    parsed = [float(part) for part in parts]
    for item in parsed:
        if item < 0 or item > 1:
            raise SystemExit('--bbox values must be between 0 and 1')
    return parsed


def main() -> None:
    args = parse_args()
    timestamp_ms = args.timestamp_ms or int(time.time() * 1000)
    material_dir = Path(args.material_dir).resolve()
    client_cert = Path(args.client_cert).resolve() if args.client_cert else material_dir / 'service-client.crt'
    client_key = Path(args.client_key).resolve() if args.client_key else material_dir / 'service-client.key'
    ca_cert = Path(args.ca_cert).resolve() if args.ca_cert else material_dir / 'service-client-ca.pem'
    missing = [path for path in (client_cert, client_key, ca_cert) if not path.exists()]
    if missing:
        raise SystemExit(
            'Missing certificate material: '
            + ', '.join(str(path) for path in missing)
        )
    payload: dict[str, object] = {
        'timestamp': timestamp_ms,
        'camera': {
            'id': args.camera_id,
            'name': args.camera_name,
        },
        'agent': {
            'id': args.agent_id,
            'name': args.agent_name,
        },
        'zone': {
            'id': args.zone_id,
            'name': args.zone_name,
        },
        'plate': {
            'text': args.plate_text,
            'confidence': args.plate_confidence,
        },
        'snapshot': {
            'publicUrl': args.snapshot_url,
        },
    }
    bbox = parse_bbox(args.bbox)
    if bbox is not None:
        payload['bbox'] = bbox

    zone: dict[str, object] = {}
    if args.zone_id:
        zone['id'] = args.zone_id
    if args.zone_name:
        zone['name'] = args.zone_name
    if zone:
        payload['zone'] = zone

    if args.snapshot_bucket:
        payload['snapshot']['bucket'] = args.snapshot_bucket
    if args.snapshot_object_key:
        payload['snapshot']['objectKey'] = args.snapshot_object_key

    if args.recording_url:
        recording: dict[str, object] = {
            'publicUrl': args.recording_url,
        }
        if args.recording_bucket:
            recording['bucket'] = args.recording_bucket
        if args.recording_object_key:
            recording['objectKey'] = args.recording_object_key
        if args.recording_duration_seconds is not None:
            recording['durationSeconds'] = args.recording_duration_seconds
        if args.recording_mime_type:
            recording['mimeType'] = args.recording_mime_type
        payload['recording'] = recording

    response = json_request(
        args.ingest_url,
        payload=payload,
        client_cert=client_cert,
        client_key=client_key,
        ca_cert=ca_cert,
    )

    output = {
        'request': {
            'url': args.ingest_url,
            'payload': payload,
        },
        'response': {
            'status': response.status,
            'body': response.body_json if response.body_json is not None else response.body_text,
        },
    }
    Path(args.output).resolve().write_text(json.dumps(output, indent=2), encoding='utf-8')
    print(json.dumps(output, indent=2))

    if response.status not in {200, 201}:
        raise SystemExit(1)


if __name__ == '__main__':
    main()

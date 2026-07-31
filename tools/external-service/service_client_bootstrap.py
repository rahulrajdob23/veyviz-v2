#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
from pathlib import Path

from service_ingest_common import (
    ensure_dir,
    generate_client_key_and_csr,
    json_request,
    write_text,
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description='Bootstrap or rotate a service-client certificate for Veyviz ingest-api access.',
    )
    parser.add_argument(
        '--bootstrap-url',
        default='https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert',
        help='Full bootstrap endpoint.',
    )
    parser.add_argument(
        '--rotate-url',
        default='https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert',
        help='Full rotate endpoint.',
    )
    parser.add_argument('--client-id')
    parser.add_argument('--bootstrap-token')
    parser.add_argument(
        '--bootstrap-json',
        help='Path to the bootstrap-token JSON returned by the admin control-plane step.',
    )
    parser.add_argument(
        '--tenant-id',
        default='demo',
        help='Tenant id used for the CSR SAN. The server remains authoritative.',
    )
    parser.add_argument(
        '--output-dir',
        default='service-client-material',
        help='Directory where the generated key, cert, CA, and metadata will be saved.',
    )
    parser.add_argument('--client-cert', help='Existing issued client certificate for rotate mode.')
    parser.add_argument('--client-key', help='Existing issued client private key for rotate mode.')
    parser.add_argument('--ca-cert', help='CA bundle for rotate mode.')
    parser.add_argument(
        '--rotate-cert-output-dir',
        help='If set, rotate the certificate and store the new material in this directory.',
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    rotation_mode = bool(args.rotate_cert_output_dir)
    if rotation_mode:
        run_rotation(args)
    else:
        run_bootstrap(args)


def run_bootstrap(args: argparse.Namespace) -> None:
    bootstrap_data = load_bootstrap_json(args.bootstrap_json) if args.bootstrap_json else {}
    client_id = args.client_id or bootstrap_data.get('clientId')
    bootstrap_token = args.bootstrap_token or bootstrap_data.get('bootstrapToken')
    bootstrap_url = args.bootstrap_url or bootstrap_data.get('bootstrapEndpoint')
    tenant_id = args.tenant_id or bootstrap_data.get('tenantId') or 'demo'

    if not client_id:
        raise SystemExit('--client-id or --bootstrap-json with clientId is required')
    if not bootstrap_token:
        raise SystemExit('--bootstrap-token or --bootstrap-json with bootstrapToken is required')

    output_dir = ensure_dir(Path(args.output_dir).resolve())
    san_uri = f'urn:veyviz:service-client:{tenant_id}:{client_id}'
    key_pem, csr_pem = generate_client_key_and_csr(client_id, san_uri=san_uri)
    response = json_request(
        bootstrap_url,
        payload={
            'clientId': client_id,
            'tenantId': tenant_id,
            'bootstrapToken': bootstrap_token,
            'csr': csr_pem,
        },
    )
    if response.status not in {200, 201}:
        raise SystemExit(
            f'bootstrap failed with status {response.status}: {response.body_text}'
        )

    data = (response.body_json or {}).get('data', {})
    cert_path = write_text(output_dir / 'service-client.crt', data['certificatePem'])
    key_path = write_text(output_dir / 'service-client.key', key_pem)
    chain_pem = ''.join(data.get('certificateChainPem', []))
    chain_path = write_text(output_dir / 'service-client-chain.pem', chain_pem)
    ca_pem = data.get('caCertificatePem') or chain_pem
    ca_path = write_text(output_dir / 'service-client-ca.pem', ca_pem)
    metadata_path = output_dir / 'bootstrap-result.json'
    metadata_path.write_text(
        json.dumps(
            {
                'clientId': data.get('clientId', client_id),
                'tenantId': data.get('tenantId', tenant_id),
                'serial': data.get('serial'),
                'issuer': data.get('issuer'),
                'bootstrapUrl': bootstrap_url,
                'rotateUrl': data.get('rotateEndpoint', args.rotate_url),
                'lprRecognitionsIngestEndpoint': data.get(
                    'lprRecognitionsIngestEndpoint',
                    'https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions',
                ),
                'certPath': str(cert_path),
                'keyPath': str(key_path),
                'chainPath': str(chain_path),
                'caPath': str(ca_path),
            },
            indent=2,
        ),
        encoding='utf-8',
    )

    print(f'certificate: {cert_path}')
    print(f'private key: {key_path}')
    print(f'ca bundle: {ca_path}')
    print(f'metadata: {metadata_path}')


def run_rotation(args: argparse.Namespace) -> None:
    missing = [
        name
        for name, value in (
            ('--rotate-url', args.rotate_url),
            ('--client-cert', args.client_cert),
            ('--client-key', args.client_key),
            ('--ca-cert', args.ca_cert),
            ('--rotate-cert-output-dir', args.rotate_cert_output_dir),
        )
        if not value
    ]
    if missing:
        raise SystemExit('rotate mode requires: ' + ', '.join(missing))

    output_dir = ensure_dir(Path(args.rotate_cert_output_dir).resolve())
    san_uri = f'urn:veyviz:service-client:{args.tenant_id}:{args.client_id}'
    key_pem, csr_pem = generate_client_key_and_csr(args.client_id, san_uri=san_uri)
    response = json_request(
        args.rotate_url,
        payload={
            'clientId': args.client_id,
            'csr': csr_pem,
        },
        client_cert=Path(args.client_cert).resolve(),
        client_key=Path(args.client_key).resolve(),
        ca_cert=Path(args.ca_cert).resolve(),
    )
    if response.status not in {200, 201}:
        raise SystemExit(
            f'rotate-cert failed with status {response.status}: {response.body_text}'
        )

    data = (response.body_json or {}).get('data', {})
    cert_path = write_text(output_dir / 'service-client-rotated.crt', data['certificatePem'])
    key_path = write_text(output_dir / 'service-client-rotated.key', key_pem)
    chain_pem = ''.join(data.get('certificateChainPem', []))
    chain_path = write_text(output_dir / 'service-client-rotated-chain.pem', chain_pem)
    metadata_path = output_dir / 'rotate-result.json'
    metadata_path.write_text(
        json.dumps(
            {
                'clientId': data.get('clientId', args.client_id),
                'serial': data.get('serial'),
                'issuer': data.get('issuer'),
                'rotateUrl': args.rotate_url,
                'certPath': str(cert_path),
                'keyPath': str(key_path),
                'chainPath': str(chain_path),
                'caPath': str(Path(args.ca_cert).resolve()),
            },
            indent=2,
        ),
        encoding='utf-8',
    )

    print(f'rotated certificate: {cert_path}')
    print(f'rotated private key: {key_path}')
    print(f'metadata: {metadata_path}')


def load_bootstrap_json(path_value: str | None) -> dict[str, str]:
    if not path_value:
        return {}
    payload = json.loads(Path(path_value).resolve().read_text(encoding='utf-8'))
    if isinstance(payload, dict):
        if isinstance(payload.get('data'), dict):
            return {
                key: value
                for key, value in payload['data'].items()
                if isinstance(value, str)
            }
        if isinstance(payload.get('rawResponse'), dict) and isinstance(payload['rawResponse'].get('data'), dict):
            return {
                key: value
                for key, value in payload['rawResponse']['data'].items()
                if isinstance(value, str)
            }
        return {key: value for key, value in payload.items() if isinstance(value, str)}
    return {}


if __name__ == '__main__':
    main()

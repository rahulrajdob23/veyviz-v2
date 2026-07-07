import json
import shutil
import ssl
import subprocess
import tempfile
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID


@dataclass
class HttpResult:
    status: int
    body_text: str
    body_json: Any | None


def ensure_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


def write_text(path: Path, content: str) -> Path:
    path.write_text(content, encoding='utf-8')
    return path


def run_command(command: list[str]) -> str:
    completed = subprocess.run(
        command,
        check=True,
        capture_output=True,
        text=True,
    )
    return completed.stdout.strip()


def resolve_executable(*candidates: str) -> str:
    for candidate in candidates:
        resolved = shutil.which(candidate)
        if resolved:
            return resolved
    raise FileNotFoundError(f"Could not locate any of: {', '.join(candidates)}")


def json_request(
    url: str,
    payload: dict[str, Any] | None = None,
    method: str = 'POST',
    headers: dict[str, str] | None = None,
    client_cert: Path | None = None,
    client_key: Path | None = None,
    ca_cert: Path | None = None,
    timeout_sec: int = 30,
) -> HttpResult:
    data = None
    request_headers = {'Content-Type': 'application/json'}
    if headers:
        request_headers.update(headers)
    if payload is not None:
        data = json.dumps(payload).encode('utf-8')
    request = urllib.request.Request(
        url=url,
        data=data,
        method=method.upper(),
        headers=request_headers,
    )

    context = ssl.create_default_context()
    if ca_cert:
        context.load_verify_locations(cafile=str(ca_cert))
    if client_cert and client_key:
        context.load_cert_chain(certfile=str(client_cert), keyfile=str(client_key))

    try:
        with urllib.request.urlopen(request, context=context, timeout=timeout_sec) as response:
            body = response.read().decode('utf-8', errors='replace')
            return HttpResult(
                status=response.getcode(),
                body_text=body,
                body_json=_try_json(body),
            )
    except urllib.error.HTTPError as error:
        body = error.read().decode('utf-8', errors='replace')
        return HttpResult(
            status=error.code,
            body_text=body,
            body_json=_try_json(body),
        )
    except (urllib.error.URLError, ssl.SSLError, OSError) as error:
        return HttpResult(
            status=0,
            body_text=str(error),
            body_json=None,
        )


def generate_client_key_and_csr(
    client_id: str,
    san_uri: str | None = None,
) -> tuple[str, str]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, client_id),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'Veyviz'),
        ]
    )
    builder = x509.CertificateSigningRequestBuilder().subject_name(subject)
    if san_uri:
        builder = builder.add_extension(
            x509.SubjectAlternativeName([x509.UniformResourceIdentifier(san_uri)]),
            critical=False,
        )
    csr = builder.sign(private_key, hashes.SHA256())
    key_pem = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.TraditionalOpenSSL,
        serialization.NoEncryption(),
    ).decode('utf-8')
    csr_pem = csr.public_bytes(serialization.Encoding.PEM).decode('utf-8')
    return key_pem, csr_pem


def materialize_temp_cert_pair(
    cert_pem: str,
    key_pem: str,
) -> tuple[tempfile.TemporaryDirectory[str], Path, Path]:
    temp_dir = tempfile.TemporaryDirectory(prefix='veyviz-service-cert-')
    cert_path = Path(temp_dir.name) / 'client.crt'
    key_path = Path(temp_dir.name) / 'client.key'
    cert_path.write_text(cert_pem, encoding='utf-8')
    key_path.write_text(key_pem, encoding='utf-8')
    return temp_dir, cert_path, key_path


def _try_json(body: str) -> Any | None:
    if not body.strip():
        return None
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        return None

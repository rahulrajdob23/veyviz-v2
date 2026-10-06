#!/usr/bin/env python3
"""Bounded, read-only inspection of two pinned public Tailscale OCI images."""

import gzip
import hashlib
import http.client
import io
import json
import os
import re
import ssl
import tarfile
import time
import urllib.parse

OUT = os.path.join(os.path.dirname(__file__), "tailscale-oci-readonly-20261006.json")
IMAGES = {
    "tailscale-operator": "sha256:3c8958c42fb3c46068e8553e11b944f2133b4671d4f36c86adc11f206746bf34",
    "tailscale-proxy": "sha256:2667499ed87ae29218f292556ba062918402dd5e92e93637af14867e4df12dd3",
}
REPOS = {"tailscale-operator": "tailscale/k8s-operator", "tailscale-proxy": "tailscale/tailscale"}
PLATFORM = {"os": "linux", "architecture": "amd64"}
ACCEPT = ", ".join((
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
))
DEADLINE = time.monotonic() + 180
MAX_REQUESTS = 20
MAX_META = 8 * 1024 * 1024
MAX_LAYER_BYTES = 64 * 1024 * 1024
MAX_TOTAL_LAYER_BYTES = 64 * 1024 * 1024
MAX_TAR_BYTES = 768 * 1024 * 1024
MAX_SELECTED_FILE = 4 * 1024 * 1024
MAX_INDEX = 16 * 1024 * 1024
ctx = ssl.create_default_context()
requests = 0
layer_bytes = 0
tar_bytes = 0


class Blocked(Exception):
    pass


def check_budget():
    if time.monotonic() >= DEADLINE:
        raise Blocked("overall 180-second deadline reached")


def open_get(url, headers=None, redirects=0):
    global requests
    check_budget()
    if requests >= MAX_REQUESTS:
        raise Blocked("20-request cap reached")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https":
        raise Blocked("refused non-HTTPS URL")
    requests += 1
    timeout = max(1, min(15, int(DEADLINE - time.monotonic())))
    conn = http.client.HTTPSConnection(parsed.hostname, parsed.port or 443, timeout=timeout, context=ctx)
    path = urllib.parse.urlunsplit(("", "", parsed.path or "/", parsed.query, ""))
    try:
        conn.request("GET", path, headers={"User-Agent": "veyviz-readonly-oci-inspector/1", **(headers or {})})
        response = conn.getresponse()
        if response.status in (301, 302, 303, 307, 308):
            location = response.getheader("Location")
            response.close()
            conn.close()
            if not location or redirects >= 3:
                raise Blocked("registry redirect limit or missing Location")
            next_url = urllib.parse.urljoin(url, location)
            next_headers = dict(headers or {})
            if urllib.parse.urlsplit(next_url).hostname != parsed.hostname:
                next_headers.pop("Authorization", None)
            return open_get(next_url, next_headers, redirects + 1)
        return conn, response
    except Exception:
        conn.close()
        raise


def read_body(url, headers=None, limit=MAX_META):
    conn, response = open_get(url, headers)
    try:
        if response.status != 200:
            raise Blocked(f"HTTP {response.status} reading public metadata")
        size = response.getheader("Content-Length")
        if size and int(size) > limit:
            raise Blocked(f"metadata content length exceeds {limit} bytes")
        parts = []
        total = 0
        while True:
            check_budget()
            part = response.read(min(65536, limit + 1 - total))
            if not part:
                break
            total += len(part)
            if total > limit:
                raise Blocked(f"metadata body exceeds {limit} bytes")
            parts.append(part)
        return b"".join(parts)
    finally:
        response.close()
        conn.close()


def verify_digest(data, digest, what):
    actual = "sha256:" + hashlib.sha256(data).hexdigest()
    if actual != digest:
        raise Blocked(f"{what} digest mismatch")
    return actual


def auth_token():
    query = urllib.parse.urlencode([
        ("service", "registry.docker.io"),
        ("scope", "repository:tailscale/k8s-operator:pull"),
        ("scope", "repository:tailscale/tailscale:pull"),
    ])
    body = read_body("https://auth.docker.io/token?" + query, limit=MAX_META)
    token = json.loads(body).get("token") or json.loads(body).get("access_token")
    if not isinstance(token, str) or not token:
        raise Blocked("registry returned no pull token")
    return token


def manifest(repo, digest, token):
    url = f"https://registry-1.docker.io/v2/{repo}/manifests/{digest}"
    body = read_body(url, {"Authorization": f"Bearer {token}", "Accept": ACCEPT}, MAX_META)
    verify_digest(body, digest, "requested manifest")
    return json.loads(body)


def platform_manifest(repo, digest, token):
    top = manifest(repo, digest, token)
    descriptors = top.get("manifests")
    if not descriptors:
        return top, digest, None
    matches = [d for d in descriptors if d.get("platform", {}).get("os") == PLATFORM["os"]
               and d.get("platform", {}).get("architecture") == PLATFORM["architecture"]]
    if len(matches) != 1:
        raise Blocked(f"expected one linux/amd64 manifest, found {len(matches)}")
    child_digest = matches[0]["digest"]
    return manifest(repo, child_digest, token), child_digest, digest


class BlobReader:
    def __init__(self, response, digest):
        self.response = response
        self.digest = digest
        self.hash = hashlib.sha256()
        self.count = 0

    def read(self, size=-1):
        global layer_bytes
        check_budget()
        if size is None or size < 0:
            size = 65536
        data = self.response.read(min(size, 65536))
        self.count += len(data)
        layer_bytes += len(data)
        if self.count > MAX_LAYER_BYTES or layer_bytes > MAX_TOTAL_LAYER_BYTES:
            raise Blocked("64-MiB compressed-layer read cap reached")
        self.hash.update(data)
        return data

    def verify(self):
        if "sha256:" + self.hash.hexdigest() != self.digest:
            raise Blocked("layer blob digest mismatch")


def selected_path(name):
    name = name.replace("\\", "/")
    while name.startswith("./"):
        name = name[2:]
    name = name.lstrip("/")
    return name


def scan_layer(repo, descriptor, token, state):
    global tar_bytes
    digest = descriptor["digest"]
    media = descriptor.get("mediaType", "")
    if "gzip" not in media and "+gzip" not in media:
        raise Blocked(f"unsupported layer media type: {media[:100]}")
    url = f"https://registry-1.docker.io/v2/{repo}/blobs/{digest}"
    conn, response = open_get(url, {"Authorization": f"Bearer {token}"})
    try:
        if response.status != 200:
            raise Blocked(f"HTTP {response.status} reading image layer")
        source = BlobReader(response, digest)
        gz = gzip.GzipFile(fileobj=source, mode="rb")
        with tarfile.open(fileobj=gz, mode="r|") as archive:
            for member in archive:
                check_budget()
                tar_bytes += max(0, member.size)
                if tar_bytes > MAX_TAR_BYTES:
                    raise Blocked("768-MiB decompressed tar-member cap reached")
                name = selected_path(member.name)
                if name.endswith("/.wh..wh..opq") or name == ".wh..wh..opq":
                    directory = name.rsplit("/", 1)[0] if "/" in name else ""
                    for target in list(state):
                        if not directory or target.startswith(directory + "/"):
                            state.pop(target, None)
                    continue
                if "/.wh." in name or name.startswith(".wh."):
                    parent, leaf = name.rsplit("/", 1) if "/" in name else ("", name)
                    target = f"{parent}/{leaf[4:]}" if parent else leaf[4:]
                    state.pop(target, None)
                    continue
                if name not in ("etc/alpine-release", "lib/apk/db/installed", "sbin/apk"):
                    continue
                if member.isfile():
                    record = {"layer": digest, "size": member.size, "type": "file"}
                    if name != "sbin/apk":
                        if member.size > MAX_SELECTED_FILE:
                            raise Blocked(f"selected file exceeds {MAX_SELECTED_FILE} bytes")
                        extracted = archive.extractfile(member)
                        content = extracted.read(MAX_SELECTED_FILE + 1) if extracted else b""
                        if len(content) > MAX_SELECTED_FILE:
                            raise Blocked("selected file read cap reached")
                        record["text"] = content.decode("utf-8", errors="replace")
                    state[name] = record
                elif member.issym() or member.islnk():
                    state[name] = {"layer": digest, "size": member.size, "type": "symlink", "link": member.linkname[:256]}
                else:
                    state.pop(name, None)
        while source.read(65536):
            pass
        source.verify()
    finally:
        response.close()
        conn.close()


def config_data(repo, descriptor, token):
    digest = descriptor["digest"]
    url = f"https://registry-1.docker.io/v2/{repo}/blobs/{digest}"
    body = read_body(url, {"Authorization": f"Bearer {token}"}, MAX_META)
    verify_digest(body, digest, "image config")
    return json.loads(body), digest


def apk_records(db):
    wanted = {"libcrypto3", "libssl3", "apk-tools"}
    found = {}
    for record in re.split(r"\n\s*\n", db or ""):
        fields = {}
        for line in record.splitlines():
            if len(line) > 2 and line[1] == ":":
                fields[line[0]] = line[2:]
        if fields.get("P") in wanted:
            found[fields["P"]] = {"version": fields.get("V"), "architecture": fields.get("A")}
    return found


def package_index(alpine_release):
    match = re.fullmatch(r"(\d+\.\d+)\.\d+", alpine_release.strip())
    if not match:
        return {"status": "blocked", "reason": "could not derive Alpine branch from /etc/alpine-release"}
    branch = match.group(1)
    url = f"https://dl-cdn.alpinelinux.org/alpine/v{branch}/main/x86_64/APKINDEX.tar.gz"
    body = read_body(url, limit=MAX_INDEX)
    digest = "sha256:" + hashlib.sha256(body).hexdigest()
    with tarfile.open(fileobj=gzip.GzipFile(fileobj=io.BytesIO(body)), mode="r|") as archive:
        member = next((item for item in archive if item.name == "APKINDEX"), None)
        if not member or member.size > MAX_INDEX:
            raise Blocked("public APKINDEX missing or exceeds cap")
        extracted = archive.extractfile(member)
        index_text = extracted.read(MAX_INDEX + 1).decode("utf-8", errors="replace") if extracted else ""
    packages = {}
    for record in re.split(r"\n\s*\n", index_text):
        fields = {}
        for line in record.splitlines():
            if len(line) > 2 and line[1] == ":":
                fields[line[0]] = line[2:]
        if fields.get("P") in ("libcrypto3", "libssl3"):
            packages.setdefault(fields["P"], []).append({
                "version": fields.get("V"), "architecture": fields.get("A"),
                "package_hash_C": fields.get("C"),
            })
    return {"status": "read", "branch": branch, "repository": "main/x86_64",
            "index_sha256": digest, "packages": packages}


def inspect_one(name, expected, token):
    repo = REPOS[name]
    manifest, selected_digest, index_digest = platform_manifest(repo, expected, token)
    config, config_digest = config_data(repo, manifest["config"], token)
    result = {
        "repository": repo, "requested_manifest_digest": expected,
        "platform_index_digest": index_digest, "linux_amd64_manifest_digest": selected_digest,
        "config_digest": config_digest,
        "manifest_media_type": manifest.get("mediaType"),
        "platform": {"os": config.get("os"), "architecture": config.get("architecture")},
        "runtime_config": {
            "Entrypoint": config.get("config", {}).get("Entrypoint"),
            "Cmd": config.get("config", {}).get("Cmd"),
            "User": config.get("config", {}).get("User"),
            "WorkingDir": config.get("config", {}).get("WorkingDir"),
        },
        "config_sha256": "sha256:" + hashlib.sha256(json.dumps(config, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
        "layers": len(manifest.get("layers", [])),
    }
    state = {}
    for layer in manifest.get("layers", []):
        scan_layer(repo, layer, token, state)
    result["filesystem"] = {key: {k: v for k, v in value.items() if k != "text"}
                            for key, value in state.items()}
    result["alpine_release"] = (state.get("etc/alpine-release", {}).get("text", "").strip() or None)
    result["apk_database_packages"] = apk_records(state.get("lib/apk/db/installed", {}).get("text", ""))
    result["apk_binary_present"] = "sbin/apk" in state
    if result["alpine_release"] and result["platform"]["architecture"] == "amd64":
        result["public_package_index"] = package_index(result["alpine_release"])
    else:
        result["public_package_index"] = {"status": "not queried", "reason": "actual Alpine release or amd64 architecture absent"}
    return result


def main():
    output = {
        "scope": "read-only public OCI image inspection; no local image/layer files",
        "started_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "limits": {"deadline_seconds": 180, "request_cap": MAX_REQUESTS,
                   "compressed_layers_total_bytes": MAX_TOTAL_LAYER_BYTES,
                   "decompressed_tar_member_bytes": MAX_TAR_BYTES,
                   "metadata_bytes_per_response": MAX_META},
        "images": {},
    }
    try:
        token = auth_token()
        for name, digest in IMAGES.items():
            output["images"][name] = inspect_one(name, digest, token)
        output["status"] = "complete"
    except Blocked as exc:
        output["status"] = "blocked"
        output["blocker"] = str(exc)
    except Exception as exc:
        output["status"] = "blocked"
        output["blocker"] = f"{type(exc).__name__}: {str(exc)[:240]}"
    output["request_count"] = requests
    output["compressed_layer_bytes_read"] = layer_bytes
    output["decompressed_tar_member_bytes"] = tar_bytes
    output["finished_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    with open(OUT, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(output, handle, indent=2)
        handle.write("\n")
    print(json.dumps({"status": output["status"], "blocker": output.get("blocker"),
                      "request_count": requests, "layer_bytes": layer_bytes,
                      "report": OUT}, separators=(",", ":")))


if __name__ == "__main__":
    main()

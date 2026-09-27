#!/usr/bin/env python3
"""Veyviz direct AI reader. Standard library control; MediaMTX copies media."""
import argparse
import base64
import re
import threading

VERSION = "0.2.0"
import datetime
import json
import os
from pathlib import Path
import random
import secrets
import signal
import ssl
import subprocess
import time
import urllib.parse
import urllib.request
import urllib.error
import uuid


def private_write(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = path.with_suffix(path.suffix + '.new')
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as file:
        file.write(value)
    os.replace(temporary, path)
    os.chmod(path, 0o600)


class Hub:
    def __init__(self, url, state, ca=None):
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != 'https' or parsed.username or parsed.query or parsed.fragment:
            raise ValueError('A trusted HTTPS ingest origin is required')
        self.url, self.state, self.ca = url.rstrip('/'), Path(state), ca
        self.identity_lock = threading.RLock()

    def request(self, method, path, body=None, enrolled=True):
        context = ssl.create_default_context(cafile=self.ca)
        if enrolled:
            with self.identity_lock:
                context.load_cert_chain(self.state / 'client.pem')
        request = urllib.request.Request(self.url + path, method=method,
            data=json.dumps(body or {}).encode(), headers={'Content-Type': 'application/json'})
        # Redirects must not forward machine identity to another host.
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                return None
        opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), NoRedirect())
        with opener.open(request, timeout=4) as response:
            data = json.load(response)
        return data.get('data', data)

    def certificate(self, *args, **kwargs):
        with self.identity_lock:
            return self._certificate(*args, **kwargs)

    def _certificate(self, client_id, bootstrap_token=None, tenant_id=None, bootstrap_endpoint=None):
        key, csr = self.state / 'pending.key', self.state / 'pending.csr'
        self.state.mkdir(parents=True, exist_ok=True, mode=0o700)
        subprocess.run(['openssl', 'req', '-new', '-newkey', 'rsa:3072', '-nodes',
            '-keyout', str(key), '-out', str(csr), '-subj', '/'],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.chmod(key, 0o600)
        body = {'clientId': client_id, 'csr': csr.read_text()}
        if bootstrap_token:
            body.update(bootstrapToken=bootstrap_token, tenantId=tenant_id)
        if bootstrap_token and bootstrap_endpoint:
            endpoint = urllib.parse.urlsplit(bootstrap_endpoint)
            authority = Hub(urllib.parse.urlunsplit((endpoint.scheme, endpoint.netloc, '', '', '')), self.state, self.ca)
            issued = authority.request('POST', endpoint.path, body, enrolled=False)
        else:
            issued = self.request('POST', '/api/service-clients/' +
                ('bootstrap-cert' if bootstrap_token else 'rotate-cert'), body, enrolled=not bootstrap_token)
        # Validate key/certificate pairing before replacing the active identity.
        private_write(self.state / 'pending.crt', issued['certificatePem'])
        ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT).load_cert_chain(self.state / 'pending.crt', key)
        private_write(self.state / 'client.pem', issued['certificatePem'] + '\n' + key.read_text())
        key.unlink(missing_ok=True)
        (self.state / 'pending.crt').unlink(missing_ok=True)
        private_write(self.state / 'identity.json', json.dumps({'clientId': client_id, 'validTo': issued['validTo']}))
        csr.unlink(missing_ok=True)


class Media:
    """One MediaMTX process; paths change without restarting other cameras."""
    def __init__(self, state, executable='mediamtx', bind='127.0.0.1:8554',
                 api_bind='127.0.0.1:9997', paths=('ai',)):
        if not re.fullmatch(r'127\.0\.0\.1:[0-9]{1,5}', api_bind):
            raise ValueError('Management API must bind to IPv4 loopback')
        if not 0 < int(api_bind.rsplit(':', 1)[1]) < 65536:
            raise ValueError('Invalid management port')
        self.state, self.executable, self.bind = Path(state), executable, bind
        self.api_bind, self.paths = api_bind, paths
        self.process = None
        self.lock = threading.RLock()
        self.api_password = secrets.token_urlsafe(32)
        credentials = self.state / 'local-credentials.json'
        if not credentials.exists():
            private_write(credentials, json.dumps({'username': 'ai', 'password': secrets.token_urlsafe(32)}))
        self.credentials = json.loads(credentials.read_text())

    def api(self, method, route, body=None):
        token = base64.b64encode(('manager:' + self.api_password).encode()).decode()
        request = urllib.request.Request('http://' + self.api_bind + '/v3/' + route,
            method=method, data=None if body is None else json.dumps(body).encode(),
            headers={'Authorization': 'Basic ' + token, 'Content-Type': 'application/json'})
        with urllib.request.urlopen(request, timeout=1) as response:
            data = response.read()
            return json.loads(data) if data else {}

    def ensure_started(self):
        if self.process and self.process.poll() is None:
            return
        config = {'logLevel': 'error', 'rtspAddress': self.bind, 'rtspTransports': ['tcp'],
            'rtmp': False, 'hls': False, 'webrtc': False, 'srt': False,
            'api': True, 'apiAddress': self.api_bind,
            'authInternalUsers': [dict(user=self.credentials['username'],
                **{'pass': self.credentials['password']},
                permissions=[{'action': 'read', 'path': path} for path in self.paths]),
                {'user': 'manager', 'pass': self.api_password, 'ips': ['127.0.0.1'],
                 'permissions': [{'action': 'api'}]}], 'paths': {}}
        private_write(self.state / 'mediamtx.json', json.dumps(config))
        self.process = subprocess.Popen([self.executable, str(self.state / 'mediamtx.json')],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline and self.process.poll() is None:
            try:
                self.api('GET', 'config/global/get')
                return
            except (OSError, ValueError):
                time.sleep(.05)
        self.stop()
        raise RuntimeError('Local media server startup failed')

    def start(self, admission, path='ai'):
        if path not in self.paths:
            raise ValueError('Unknown local camera path')
        url = urllib.parse.urlsplit(admission['readUrl'])
        if url.scheme not in ('rtsp', 'rtsps') or not url.hostname:
            raise ValueError('Direct RTSP admission is required')
        host = '[' + url.hostname + ']' if ':' in url.hostname else url.hostname
        source = urllib.parse.urlunsplit((url.scheme,
            urllib.parse.quote(admission['username'], safe='') + ':' +
            urllib.parse.quote(admission['password'], safe='') + '@' + host +
            (':' + str(url.port) if url.port else ''), url.path, url.query, ''))
        with self.lock:
            self.ensure_started()
            self.remove(path)
            self.api('POST', 'config/paths/add/' + urllib.parse.quote(path, safe=''),
                     {'source': source, 'rtspTransport': 'tcp', 'sourceOnDemand': False})

    def ready(self, path='ai'):
        if not self.process or self.process.poll() is not None:
            return False
        try:
            return bool(self.api('GET', 'paths/get/' + urllib.parse.quote(path, safe='')).get('ready'))
        except (OSError, ValueError):
            return False

    def remove(self, path):
        with self.lock:
            if not self.process or self.process.poll() is not None:
                return
            try:
                self.api('DELETE', 'config/paths/delete/' + urllib.parse.quote(path, safe=''))
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    self.stop()  # Fail closed if a revoked path cannot be removed.
                    raise
            except Exception:
                self.stop()
                raise

    def stop(self):
        with self.lock:
            if self.process:
                self.process.terminate()
                try:
                    self.process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait()
                self.process = None
            (self.state / 'mediamtx.json').unlink(missing_ok=True)


class CameraMedia:
    def __init__(self, media, path):
        self.media, self.path = media, path

    def start(self, admission):
        self.media.start(admission, self.path)

    def ready(self):
        return self.media.ready(self.path)

    def stop(self):
        self.media.remove(self.path)


def camera_list(config):
    cameras = config.get('cameras')
    if cameras is None:
        cameras = [{'agentId': config.get('agentId'), 'cameraId': config.get('cameraId'), 'path': 'ai'}]
    if not isinstance(cameras, list) or not cameras:
        raise ValueError('Configure at least one camera')
    result, paths, targets = [], set(), set()
    for camera in cameras:
        if not isinstance(camera, dict):
            raise ValueError('Camera must be an object')
        agent, camera_id = camera.get('agentId', config.get('agentId')), camera.get('cameraId')
        path = camera.get('path', camera_id)
        if not all(isinstance(v, str) and v.strip() for v in (agent, camera_id)):
            raise ValueError('Each camera needs agentId and cameraId')
        if not isinstance(path, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', path):
            raise ValueError('Camera path must contain only letters, numbers, hyphens or underscores')
        if path in paths or (agent, camera_id) in targets:
            raise ValueError('Duplicate camera or local path')
        paths.add(path)
        targets.add((agent, camera_id))
        result.append({'agentId': agent, 'cameraId': camera_id, 'path': path})
    return result


def camera_worker(reader, stopping, path):
    try:
        while not stopping.is_set():
            try:
                reader.tick()
            except Exception:
                print('Camera ' + path + ' unavailable; retrying within authorization deadline', flush=True)
            stopping.wait(1 if reader.session else 4)
    finally:
        reader.close()


def expiry_seconds(value):
    if isinstance(value, (int, float)):
        return float(value)
    return datetime.datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()


class Reader:
    def __init__(self, hub, media, agent_id, camera_id, clock=time.monotonic, wall=time.time):
        self.hub, self.media = hub, media
        self.target = {'agentId': agent_id, 'cameraId': camera_id}
        self.clock, self.wall = clock, wall
        self.session = None
        self.deadline = self.next_renew = 0
        self.unready_since = None

    def apply(self, session, requested_at):
        remaining = expiry_seconds(session['expiresAt']) - self.wall()
        if remaining <= 0 or remaining > 301:
            raise ValueError('Invalid applied authorization expiry')
        self.deadline = self.clock() + remaining
        # Account for request latency; never extend the lease on a failed renewal.
        self.next_renew = requested_at + random.uniform(54, 60)
        self.session = session

    def open(self):
        requested = self.clock()
        session = self.hub.request('POST', '/api/live/ai-sessions',
            dict(self.target, idempotencyKey=str(uuid.uuid4())))
        self.apply(session, requested)
        self.media.start(session['admission'])
        self.unready_since = self.clock()

    def close(self):
        self.media.stop()
        session, self.session = self.session, None
        if session:
            try:
                self.hub.request('DELETE', '/api/live/ai-sessions/' + urllib.parse.quote(session['sessionId'], safe=''))
            except Exception:
                pass  # Connector still enforces its last applied expiry.

    def tick(self):
        if self.session and self.clock() >= self.deadline:
            self.close()
            raise RuntimeError('Applied authorization expired')
        if not self.session:
            self.open()
            return
        if self.clock() >= self.next_renew:
            started = self.clock()
            try:
                updated = self.hub.request('PATCH', '/api/live/ai-sessions/' + urllib.parse.quote(self.session['sessionId'], safe=''))
                self.apply(updated, started)
            except urllib.error.HTTPError as error:
                if error.code in (401, 403, 404, 410):
                    self.close()
                    raise RuntimeError('AI session authorization withdrawn') from None
                self.next_renew = self.clock() + 5
            except Exception:
                self.next_renew = self.clock() + 5
                if self.clock() >= self.deadline:
                    self.close()
                    raise RuntimeError('Applied authorization expired')
        if self.clock() >= self.deadline:
            self.close()
            raise RuntimeError('Applied authorization expired')
        if self.media.ready():
            self.unready_since = None
        else:
            self.unready_since = self.unready_since or self.clock()
            if self.clock() - self.unready_since >= 10:
                self.close()
                self.open()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', action='version', version=VERSION)
    parser.add_argument('action', choices=['enroll', 'rotate', 'run'])
    parser.add_argument('--config', required=True)
    args = parser.parse_args()
    os.umask(0o077)
    config = json.loads(Path(args.config).read_text())
    hub = Hub(config['ingestOrigin'], config['stateDirectory'], config.get('serverCaFile'))
    if args.action != 'run':
        token = os.environ.get('VEYVIZ_BOOTSTRAP_TOKEN') if args.action == 'enroll' else None
        if args.action == 'enroll' and not token:
            raise ValueError('Enrollment requires VEYVIZ_BOOTSTRAP_TOKEN')
        hub.certificate(config['clientId'], token, config.get('tenantId'), config.get('bootstrapEndpoint'))
        return
    cameras = camera_list(config)
    media = Media(config['stateDirectory'], config.get('mediaMtxBinary', 'mediamtx'),
                  config.get('bind', '127.0.0.1:8554'), config.get('apiBind', '127.0.0.1:9997'),
                  [camera['path'] for camera in cameras])
    stopping = threading.Event()
    def stop(*_):
        stopping.set()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    workers = [threading.Thread(target=camera_worker, args=(
        Reader(hub, CameraMedia(media, camera['path']), camera['agentId'], camera['cameraId']),
        stopping, camera['path'])) for camera in cameras]
    try:
        for worker in workers:
            worker.start()
        while not stopping.wait(10):
            try:
                identity = json.loads((hub.state / 'identity.json').read_text())
                if expiry_seconds(identity['validTo']) - time.time() < 86400:
                    hub.certificate(config['clientId'])
            except Exception:
                print('Certificate rotation unavailable; existing authorization deadlines still apply', flush=True)
    finally:
        stopping.set()
        for worker in workers:
            if worker.ident is not None:
                worker.join()
        media.stop()


if __name__ == '__main__':
    main()

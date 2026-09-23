#!/usr/bin/env python3
"""Veyviz direct AI reader. Standard library control; MediaMTX copies media."""
import argparse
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

    def request(self, method, path, body=None, enrolled=True):
        context = ssl.create_default_context(cafile=self.ca)
        if enrolled:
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

    def certificate(self, client_id, bootstrap_token=None, tenant_id=None, bootstrap_endpoint=None):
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
    def __init__(self, state, executable='mediamtx', bind='127.0.0.1:8554'):
        self.state, self.executable, self.bind = Path(state), executable, bind
        self.process = None
        credentials = self.state / 'local-credentials.json'
        if not credentials.exists():
            private_write(credentials, json.dumps({'username': 'ai', 'password': secrets.token_urlsafe(32)}))
        self.credentials = json.loads(credentials.read_text())

    def start(self, admission):
        self.stop()
        url = urllib.parse.urlsplit(admission['readUrl'])
        if url.scheme not in ('rtsp', 'rtsps') or not url.hostname:
            raise ValueError('Direct RTSP admission is required')
        host = '[' + url.hostname + ']' if ':' in url.hostname else url.hostname
        source = urllib.parse.urlunsplit((url.scheme,
            urllib.parse.quote(admission['username'], safe='') + ':' +
            urllib.parse.quote(admission['password'], safe='') + '@' + host +
            (':' + str(url.port) if url.port else ''), url.path, url.query, ''))
        config = {'logLevel': 'error', 'rtspAddress': self.bind, 'rtspTransports': ['tcp'],
            'rtmp': False, 'hls': False, 'webrtc': False, 'srt': False,
            'api': True, 'apiAddress': '127.0.0.1:9997',
            'authInternalUsers': [dict(user=self.credentials['username'], pass_=self.credentials['password'],
                permissions=[{'action': 'read', 'path': 'ai'}]),
                {'user': 'any', 'ips': ['127.0.0.1'], 'permissions': [{'action': 'api'}]}],
            'paths': {'ai': {'source': source, 'rtspTransport': 'tcp', 'sourceOnDemand': False}}}
        config['authInternalUsers'][0]['pass'] = config['authInternalUsers'][0].pop('pass_')
        private_write(self.state / 'mediamtx.json', json.dumps(config))
        self.process = subprocess.Popen([self.executable, str(self.state / 'mediamtx.json')],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def ready(self):
        if not self.process or self.process.poll() is not None:
            return False
        try:
            with urllib.request.urlopen('http://127.0.0.1:9997/v3/paths/get/ai', timeout=1) as response:
                return bool(json.load(response).get('ready'))
        except (OSError, ValueError):
            return False

    def stop(self):
        if self.process:
            self.process.terminate()
            try:
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
            self.process = None
        (self.state / 'mediamtx.json').unlink(missing_ok=True)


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
    media = Media(config['stateDirectory'], config.get('mediaMtxBinary', 'mediamtx'), config.get('bind', '127.0.0.1:8554'))
    reader = Reader(hub, media, config['agentId'], config['cameraId'])
    stopping = False
    def stop(*_):
        nonlocal stopping
        stopping = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        while not stopping:
            try:
                reader.tick()
                identity = json.loads((hub.state / 'identity.json').read_text())
                if expiry_seconds(identity['validTo']) - time.time() < 86400:
                    hub.certificate(config['clientId'])
            except Exception:
                # Never print server bodies, admission URLs, keys or tokens.
                print('AI reader unavailable; retrying with existing authorization deadline', flush=True)
                if not reader.session:
                    time.sleep(4)
            time.sleep(1)
    finally:
        reader.close()


if __name__ == '__main__':
    main()

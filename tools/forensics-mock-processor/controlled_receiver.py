"""Authenticated, durable admission recorder for controlled Hub tests; no AI inference."""
import hashlib
import hmac
import json
import os
import sqlite3
import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

CALLBACK = 'https://ingest-staging.veyviz.com/ingest-api/api/forensics/callbacks/search-results'

def dispatch_identity(payload, tenant):
    if payload.get('tenantId') != tenant or payload.get('callbackUrl') != CALLBACK:
        raise ValueError('tenant or callback binding differs')
    source, person = payload.get('source'), payload.get('person')
    if not isinstance(source, dict) or not isinstance(person, dict) or source.get('type') != 'recording':
        raise ValueError('registered recording and person required')
    fields = {'tenantId': tenant, 'searchId': payload.get('searchId'), 'taskId': payload.get('taskId'),
              'personId': person.get('personId'), 'recordingId': source.get('recordingId'), 'cameraId': source.get('cameraId')}
    if any(not isinstance(value, str) or not value or len(value) > 200 or any(marker in value for marker in ['://', '?', '#']) for value in fields.values()):
        raise ValueError('committed identity fields required')
    interval = source.get('recordingInterval')
    if not isinstance(interval, dict) or interval.get('basis') != 'recordings_owner' or not interval.get('from') or not interval.get('to'):
        raise ValueError('owner recording interval required')
    start = datetime.datetime.fromisoformat(interval['from'].replace('Z', '+00:00'))
    end = datetime.datetime.fromisoformat(interval['to'].replace('Z', '+00:00'))
    if start >= end or any(not isinstance(source[key], str) or len(source[key]) > 200 or
        any(marker in source[key] for marker in ['://', '?', '#']) for key in ['siteId', 'zoneId'] if source.get(key)):
        raise ValueError('owner recording scope required')
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()
    return {**fields, 'dispatchSHA256': digest, 'recordingInterval': {key: interval[key] for key in ['from', 'to', 'basis']},
            **{key: source[key] for key in ['siteId', 'zoneId'] if source.get(key)}}

class AdmissionStore:
    def __init__(self, path):
        self.path = path
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(path) as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS jobs (tenant TEXT, search TEXT, task TEXT, digest TEXT, job TEXT, body TEXT, PRIMARY KEY(tenant, search, task))')

    def admit(self, body):
        canonical = json.dumps(body, sort_keys=True, separators=(',', ':'))
        digest = body['dispatchSHA256']
        job = 'hub-mock-' + hashlib.sha256((body['tenantId'] + ':' + body['searchId'] + ':' + body['taskId']).encode()).hexdigest()[:24]
        identity = (body['tenantId'], body['searchId'], body['taskId'])
        with sqlite3.connect(self.path) as db:
            db.execute('PRAGMA synchronous=FULL')
            db.execute('BEGIN IMMEDIATE')
            existing = db.execute('SELECT digest,job FROM jobs WHERE tenant=? AND search=? AND task=?', identity).fetchone()
            if existing:
                if existing[0] != digest:
                    raise ValueError('dispatch conflicts with committed identity')
                return existing[1], True
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?)', (*identity, digest, job, canonical))
        return job, False

    def read(self, tenant, search):
        with sqlite3.connect(self.path) as db:
            rows = db.execute('SELECT job,body FROM jobs WHERE tenant=? AND search=? ORDER BY task LIMIT 100', (tenant, search)).fetchall()
        return [{**json.loads(body), 'jobId': job} for job, body in rows]

def handler(store, bearer, tenant):
    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def authorized(self):
            supplied = self.headers.get('Authorization', '')
            return len(supplied) <= 1024 and supplied.isascii() and hmac.compare_digest(supplied, 'Bearer ' + bearer)

        def do_GET(self):
            uri = urlsplit(self.path)
            if uri.path == '/health':
                return self.reply(200, {'ok': True, 'kind': 'controlled-hub-mock'})
            if not self.authorized():
                return self.reply(401, {'error': 'authentication required'})
            search = parse_qs(uri.query).get('searchId', [''])[0]
            if uri.path != '/jobs' or not search:
                return self.reply(404, {'error': 'not found'})
            return self.reply(200, {'data': store.read(tenant, search)})

        def do_POST(self):
            if not self.authorized():
                return self.reply(401, {'error': 'authentication required'})
            if self.path != '/api/forensics/searches':
                return self.reply(404, {'error': 'not found'})
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= 65536:
                    return self.reply(413, {'error': 'request size invalid'})
                payload = json.loads(self.rfile.read(size))
                if self.headers.get('x-veyviz-tenant-id') != tenant:
                    return self.reply(403, {'error': 'tenant header differs'})
                identity = dispatch_identity(payload, tenant)
            except (ValueError, TypeError, AttributeError, KeyError):
                return self.reply(400, {'error': 'committed recording dispatch required'})
            try:
                job, duplicate = store.admit(identity)
                return self.reply(202, {'accepted': True, 'job_id': job, 'duplicate': duplicate})
            except ValueError:
                return self.reply(409, {'error': 'dispatch identity conflict'})

        def log_message(self, *_):
            pass
    return Handler

if __name__ == '__main__':
    bearer = os.environ['FORENSICS_PROCESSOR_BEARER_TOKEN'].strip()
    if not bearer:
        raise SystemExit('Protected processor bearer is required')
    store = AdmissionStore(os.environ.get('MOCK_STORE_PATH', '/data/jobs.sqlite3'))
    ThreadingHTTPServer(('0.0.0.0', 8765), handler(store, bearer, os.environ['MOCK_TENANT_ID'])).serve_forever()

"""Restore one preserved artifact without running app code or contacting staging."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--archive', required=True, type=Path)
parser.add_argument('--path', required=True, help='Original artifact path; container members use archive::member')
parser.add_argument('--output', required=True, type=Path)
parser.add_argument('--repo', type=Path, default=Path(__file__).resolve().parents[2])
args = parser.parse_args()
if args.output.exists():
    parser.error('Output already exists; choose a new file.')

with zipfile.ZipFile(args.archive) as archive:
    with archive.open('reference-paths.jsonl') as index:
        record = next((row for line in index if (row := json.loads(line)).get('path') == args.path
                       and row.get('action') in ('stored', 'git')), None)
    if record is None:
        parser.error('No retained file at this path; inspect reference-paths.jsonl for container members.')
    if record['action'] == 'stored':
        if not re.fullmatch(r'objects/[0-9a-f]{64}', record['entry']):
            parser.error('Invalid archived object identifier.')
        data = archive.read(record['entry'])
    else:
        if not re.fullmatch(r'[0-9a-f]{40}', record['gitBlob']):
            parser.error('Invalid Git object identifier.')
        data = subprocess.check_output(['git', '-C', str(args.repo), 'cat-file', 'blob', record['gitBlob']])
    if len(data) != record['bytes'] or hashlib.sha256(data).hexdigest() != record['sha256']:
        parser.error('Preserved content failed verification; nothing was written.')
    with args.output.open('xb') as output:
        output.write(data)
print('Restored and verified:', args.output)

"""Opt-in real-media proof; never logs credentials or admission URLs."""
import argparse
import json
import subprocess
import tempfile
import time

from reader import Media


parser = argparse.ArgumentParser()
parser.add_argument('--source', required=True, help='Local authorized test source, without secrets')
parser.add_argument('--mediamtx', required=True)
args = parser.parse_args()
with tempfile.TemporaryDirectory() as state:
    media = Media(state, args.mediamtx, '127.0.0.1:18554')
    started = time.monotonic()
    try:
        media.start({'readUrl': args.source, 'username': 'proof', 'password': 'proof'})
        while not media.ready() and time.monotonic() - started < 10:
            time.sleep(.1)
        if not media.ready():
            raise RuntimeError('Local forwarding listener did not become ready')
        url = 'rtsp://ai:' + media.credentials['password'] + '@127.0.0.1:18554/ai'
        proof = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error',
            '-rtsp_transport', 'tcp', '-i', url, '-t', '3', '-an', '-f', 'null', '-',
            '-progress', 'pipe:1'], capture_output=True, text=True, timeout=15)
        frames = [int(line.split('=')[1]) for line in proof.stdout.splitlines() if line.startswith('frame=')]
        if proof.returncode or not frames or max(frames) < 3:
            raise RuntimeError('Forwarded stream did not decode')
        print(json.dumps({'decodedFrames': max(frames), 'elapsedSeconds': round(time.monotonic() - started, 2), 'transcoding': False}))
    finally:
        media.stop()

"""Optional Root-only Cloud fixture preparation; no owner records/settings/credentials changed.
Not called by the admission packet. Run after its actual recordings image pin is selected.
"""
import hashlib,json,pathlib,subprocess

def prepare(pod,container,expected_image_id,actual_image_id,out_dir):
    assert container=='recordings-service' and expected_image_id==actual_image_id,'EXACT_EXISTING_RECORDINGS_RUNTIME_PIN_REQUIRED'
    destination=pathlib.Path(out_dir);destination.mkdir(exist_ok=True)
    evidence={'synthetic':True,'source':'ffmpeg lavfi static blue color; no face/person/camera input','businessWrites':0,'media':{}}
    for seconds in (20,40):
        command=['kubectl','-n','veyviz-staging','exec',pod,'-c',container,'--','ffmpeg','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=320x240:r=10','-t',str(seconds),'-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']
        result=subprocess.run(command,capture_output=True,timeout=90)
        (destination/f'media{seconds}.command.json').write_text(json.dumps(command))
        (destination/f'media{seconds}.stderr.private.txt').write_bytes(result.stderr)
        assert result.returncode==0,'EXISTING_FFMPEG_FIXTURE_GENERATION_FAILED_STOP'
        raw=result.stdout;assert 0<len(raw)<20*1024*1024 and raw[4:8]==b'ftyp','FINITE_MP4_REQUIRED'
        file=destination/f'media{seconds}.mp4';file.write_bytes(raw)
        evidence['media'][f'media{seconds}']={'path':str(file),'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'declaredGeneratorSeconds':seconds}
    (destination/'static-media.actual.json').write_text(json.dumps(evidence,indent=2))
    return evidence

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser();parser.add_argument('--runtime',required=True);parser.add_argument('--out',required=True)
    args=parser.parse_args();runtime=json.loads(pathlib.Path(args.runtime).read_text())
    # Root provides an independently captured exact image pin, not a self-approved latest image.
    assert runtime['expectedImageID']==runtime['imageID'],'INDEPENDENT_RUNTIME_PIN_REQUIRED'
    print(json.dumps(prepare(runtime['pod'],runtime['container'],runtime['expectedImageID'],runtime['imageID'],args.out)))

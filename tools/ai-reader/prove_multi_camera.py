"""Real-media isolation test. Provide a private admission JSON, never log its URL."""
import argparse,json,tempfile,time,subprocess,urllib.parse
from reader import Media
p=argparse.ArgumentParser();p.add_argument('--admission',required=True);p.add_argument('--mediamtx',required=True);p.add_argument('--port',type=int,default=28554);p.add_argument('--api-port',type=int,default=29997);a=p.parse_args()
with tempfile.TemporaryDirectory() as state:
 m=Media(state,a.mediamtx,'127.0.0.1:'+str(a.port),'127.0.0.1:'+str(a.api_port),['cam-a','cam-b'])
 receiver=None
 try:
  admission=json.load(open(a.admission));m.start(admission,'cam-a');m.start(admission,'cam-b')
  deadline=time.monotonic()+15
  while not all(m.ready(k) for k in m.paths) and time.monotonic()<deadline:time.sleep(.1)
  assert all(m.ready(k) for k in m.paths),'Both feeds must become ready'
  server_pid=m.process.pid
  url='rtsp://ai:'+urllib.parse.quote(m.credentials['password'],safe='')+'@127.0.0.1:'+str(a.port)+'/cam-b'
  receiver=subprocess.Popen(['ffmpeg','-v','error','-rtsp_transport','tcp','-i',url,'-t','10','-an','-f','null','-','-progress','pipe:1'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
  time.sleep(3);m.remove('cam-a');assert m.ready('cam-b')
  m.start(admission,'cam-a');assert m.process.pid==server_pid
  output,_=receiver.communicate(timeout=20)
  frames=[int(l.split('=')[1]) for l in output.splitlines() if l.startswith('frame=')]
  assert receiver.returncode==0 and frames and max(frames)>20,'Other camera must keep decoding'
  print(json.dumps({'pass':True,'otherCameraDecodedFrames':max(frames),'sharedMediaServerRestarted':False,'removedAndRestoredPath':'cam-a'}))
 finally:
  if receiver and receiver.poll() is None:receiver.kill();receiver.wait()
  m.stop()

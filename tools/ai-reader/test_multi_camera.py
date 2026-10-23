import json, tempfile, unittest, threading
from unittest.mock import Mock
from reader import camera_list, CameraMedia, Media, Reader, camera_worker

class MultiCameraTests(unittest.TestCase):
 def test_config_and_legacy(self):
  self.assertEqual(camera_list({'agentId':'box','cameraId':'one'})[0]['path'],'ai')
  self.assertEqual([c['path'] for c in camera_list({'agentId':'box','cameras':[{'cameraId':'one'},{'cameraId':'two'}]})],['one','two'])
  for cameras in ([],[{'cameraId':'../x'}],[{'cameraId':'a'},{'cameraId':'a'}],[{'cameraId':'a','path':'same'},{'cameraId':'b','path':'same'}]):
   with self.assertRaises(ValueError):camera_list({'agentId':'box','cameras':cameras})
 def test_paths_are_isolated(self):
  media=Mock();a=CameraMedia(media,'a');b=CameraMedia(media,'b')
  a.start({'x':1});b.start({'x':2});a.stop();b.ready()
  media.remove.assert_called_once_with('a');media.ready.assert_called_once_with('b')
  media.stop.assert_not_called()
 def test_revocation_only_closes_affected_reader(self):
  import urllib.error
  now=[1000];hub=Mock();media=Mock()
  hub.request.return_value={'sessionId':'a','expiresAt':1300,'admission':{}}
  a=Reader(hub,CameraMedia(media,'a'),'box','a',lambda:now[0],lambda:now[0])
  b=Reader(hub,CameraMedia(media,'b'),'box','b',lambda:now[0],lambda:now[0])
  a.tick();b.tick();now[0]=1061
  hub.request.side_effect=urllib.error.HTTPError('',403,'denied',{},None)
  with self.assertRaises(RuntimeError):a.tick()
  self.assertIsNotNone(b.session);media.remove.assert_called_once_with('a')
 def test_failed_camera_does_not_block_other_worker(self):
  stop=threading.Event();failed=Mock();healthy=Mock()
  failed.session=None;failed.tick.side_effect=OSError()
  healthy.session={};healthy.tick.side_effect=stop.set
  threads=[threading.Thread(target=camera_worker,args=(r,stop,p)) for r,p in ((failed,'bad'),(healthy,'good'))]
  for t in threads:t.start()
  for t in threads:t.join(2)
  self.assertTrue(all(not t.is_alive() for t in threads));healthy.tick.assert_called_once()
 def test_failed_path_removal_fails_closed(self):
  with tempfile.TemporaryDirectory() as directory:
   media=Media(directory);media.process=Mock();media.process.poll.return_value=None
   process=media.process;media.api=Mock(side_effect=OSError('unreachable'))
   with self.assertRaises(OSError):media.remove('ai')
   process.terminate.assert_called_once();self.assertIsNone(media.process)
 def test_renewals_keep_both_paths_running(self):
  now=[1000];hub=Mock();media=Mock();media.ready.return_value=True
  hub.request.return_value={'sessionId':'a','expiresAt':1300,'admission':{}}
  readers=[Reader(hub,CameraMedia(media,p),'box',p,lambda:now[0],lambda:now[0]) for p in ('a','b')]
  for r in readers:r.tick()
  now[0]=1061;hub.request.return_value={'sessionId':'a','expiresAt':1361,'admission':{}}
  for r in readers:r.tick()
  self.assertEqual(media.start.call_count,2);media.remove.assert_not_called()
  self.assertTrue(all(r.deadline==1361 for r in readers))
 def test_api_must_be_private(self):
  with self.assertRaises(ValueError):Media('.',api_bind='0.0.0.0:9997')

if __name__=='__main__':unittest.main()

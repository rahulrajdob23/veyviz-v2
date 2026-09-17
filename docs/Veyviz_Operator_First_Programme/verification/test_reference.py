import sys, unittest
from pathlib import Path
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'reference_code'))
from episode_reference import State, Sample, step
from delivery_reference import Receipts, same_accessory_match

class EpisodeTests(unittest.TestCase):
    def test_one_hour_one_opening(self):
        s=State();events=[]
        for t in range(0,3601,10):
            s, ev=step(s,Sample(t,max(0,t-10),True),10,30);events+=ev
        self.assertEqual(events.count('opened'),1); self.assertEqual(s.occurrence,1)
    def test_timer_cannot_prove_hold(self):
        s,_=step(State(),Sample(0,0,True),120,30)
        s,e=step(s,Sample(120,120,True),120,30)
        self.assertNotIn('opened',e); self.assertFalse(s.has_open_case)
    def test_missing_never_closes(self):
        s,_=step(State(),Sample(0,0,True),0,30)
        s,e=step(s,Sample(50,50,None),0,30)
        self.assertEqual(e,['evidence_lost']);self.assertTrue(s.has_open_case)
    def test_clear_requires_observed_duration(self):
        s,_=step(State(),Sample(0,0,True),0,30)
        s,e=step(s,Sample(10,10,False),0,30)
        self.assertEqual(s.phase,'clearing')
        s,e=step(s,Sample(40,10,False),0,30)
        self.assertEqual(e,['closed'])
    def test_recovery_same_case(self):
        s,_=step(State(),Sample(0,0,True),0,30)
        s,_=step(s,Sample(20,20,None),0,30)
        s,e=step(s,Sample(40,40,True),0,30)
        self.assertEqual(s.occurrence,1); self.assertNotIn('opened',e)
    def test_two_camera_subjects(self):
        states={x:State() for x in ['front','back']}
        for x in states: states[x],_=step(states[x],Sample(0,0,True),0,30)
        self.assertTrue(all(s.has_open_case for s in states.values()))
    def test_new_track_new_hold(self):
        first,_=step(State(),Sample(0,0,True),120,30)
        second,e=step(State(),Sample(120,120,True),120,30)
        self.assertFalse(second.has_open_case)
    def test_no_late_overwrite(self):
        s,_=step(State(),Sample(100,100,True),0,30)
        nxt,e=step(s,Sample(90,90,False),0,30)
        self.assertEqual(nxt,s)
    def test_cooldown_not_heartbeat_alert_timer(self):
        s,_=step(State(),Sample(0,0,True),0,0,60)
        s,_=step(s,Sample(1,1,False),0,0,60)
        s,e=step(s,Sample(2,2,True),0,0,60)
        self.assertNotIn('opened',e)

class ReceiptTests(unittest.TestCase):
    def test_gap_is_not_committed(self):
        r=Receipts();r.accept(1,{'value':1});r.accept(3,{'value':1})
        self.assertEqual(r.contiguous,1)
        r.accept(2,{'value':1});self.assertEqual(r.contiguous,3)
    def test_same_content_retry(self):
        r=Receipts();self.assertEqual(r.accept(1,{'x':1}),'applied')
        self.assertEqual(r.accept(1,{'x':1}),'duplicate')
    def test_conflicting_content(self):
        r=Receipts();r.accept(1,{'x':1})
        with self.assertRaises(ValueError):r.accept(1,{'x':2})
    def test_same_value_new_time_not_duplicate(self):
        r=Receipts();r.accept(1,{'x':1,'at':0})
        self.assertEqual(r.accept(2,{'x':1,'at':10}),'applied')
    def test_new_producer_generation_separate(self):
        old,new=Receipts(),Receipts();old.accept(1,{'x':1});self.assertEqual(new.accept(1,{'x':2}),'applied')
    def test_950_exact_events_50_duplicate(self):
        r=Receipts();applied=0
        for s in list(range(1,951))+list(range(1,51)):
            applied += r.accept(s,{'delta':1,'id':s})=='applied'
        self.assertEqual(applied,950);self.assertEqual(r.contiguous,950)
    def test_accessory_pair_not_flattened(self):
        a=[{'type':'backpack','colors':['red']},{'type':'handbag','colors':['black']}]
        self.assertFalse(same_accessory_match(a,'backpack','black'))
    def test_accessory_actual_match(self):
        self.assertTrue(same_accessory_match([{'type':'backpack','colors':['black']}],'backpack','black'))

class TimeTests(unittest.TestCase):
    def test_site_day_not_utc_midnight(self):
        d=datetime(2026,9,5,0,0,tzinfo=ZoneInfo('Asia/Kolkata')).astimezone(timezone.utc)
        self.assertEqual(d.isoformat(),'2026-09-04T18:30:00+00:00')
    def test_spring_day_not_fixed_24h(self):
        z=ZoneInfo('America/New_York');a=datetime(2026,3,8,tzinfo=z);b=datetime(2026,3,9,tzinfo=z)
        self.assertEqual((b.astimezone(timezone.utc)-a.astimezone(timezone.utc)).total_seconds(),23*3600)
    def test_autumn_day_not_fixed_24h(self):
        z=ZoneInfo('America/New_York');a=datetime(2026,11,1,tzinfo=z);b=datetime(2026,11,2,tzinfo=z)
        self.assertEqual((b.astimezone(timezone.utc)-a.astimezone(timezone.utc)).total_seconds(),25*3600)

if __name__=='__main__':unittest.main(verbosity=2)

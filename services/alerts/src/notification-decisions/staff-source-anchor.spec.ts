import {uniqueStaffAnchor} from './staff-source-anchor';
it('selects the same unique proven opening independent of contributor order and holds ambiguity',()=>{
 const a={id:'a',matches:false},b={id:'b',matches:true};
 expect(uniqueStaffAnchor([a,b])).toBe('b');expect(uniqueStaffAnchor([b,a])).toBe('b');
 expect(()=>uniqueStaffAnchor([a,{...b,matches:false}])).toThrow('response_policy_follow_up_source_unavailable');
 expect(()=>uniqueStaffAnchor([{...a,matches:true},b])).toThrow('response_policy_follow_up_source_unavailable');
});

import {policyNotificationText} from './policy-notification-renderer';
import {PolicyNotificationRouteSchema,policyRouteRef,policyRouteQuietHoursOpen} from './policy-notification-routes';
const route=()=>PolicyNotificationRouteSchema.parse({version:1,tenantId:'tenant',policyId:'policy',stageId:'stage',routeRef:policyRouteRef('tenant','policy','stage','recipient'),
  recipientId:'recipient',principalId:'principal',revision:1,consent:'opted_in',enabled:true,registryIds:['camera'],typeKeys:['type'],severities:['medium'],purposes:['operational'],
  quietHours:{timezone:'Asia/Kolkata',blocked:[{day:1,startMinute:60,endMinute:120}]}});
it('renders a neutral stage/reminder reference without source details, media or URLs',()=>{
  const view={reference:`notification-occurrence:${'a'.repeat(64)}`,kind:'reminder',severity:'medium',occurredAt:0,reasonCount:2};
  expect(policyNotificationText(view).subject).toBe('Response policy reminder');
  expect(policyNotificationText(view,'ar').text).toContain(view.reference);
  expect(()=>policyNotificationText({...view,snapshotUrl:'https://private.invalid'})).toThrow();
  expect(()=>policyNotificationText({...view,reference:'qa@example.invalid'})).toThrow();
});
it('evaluates local quiet-hour boundaries without guessing the operator timezone',()=>{
  const value=route();
  expect(policyRouteQuietHoursOpen(value,Date.parse('2026-11-01T19:29:59Z'))).toBe(true);
  expect(policyRouteQuietHoursOpen(value,Date.parse('2026-11-01T19:30:00Z'))).toBe(false);
  expect(policyRouteQuietHoursOpen(value,Date.parse('2026-11-01T20:30:00Z'))).toBe(true);
  expect(PolicyNotificationRouteSchema.safeParse({...value,routeRef:policyRouteRef('foreign','policy','stage','recipient')}).success).toBe(false);
  expect(PolicyNotificationRouteSchema.safeParse({...value,principalId:'contact@example.invalid'}).success).toBe(false);
  expect(PolicyNotificationRouteSchema.safeParse({...value,recipientId:'email-contact@example.invalid'}).success).toBe(false);
});

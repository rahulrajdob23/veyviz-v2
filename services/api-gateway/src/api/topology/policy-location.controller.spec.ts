import 'reflect-metadata';
import {METHOD_METADATA,PATH_METADATA} from '@nestjs/common/constants';
import {RequestMethod} from '@nestjs/common';
import {PERMISSIONS_KEY} from '../../auth/permissions.decorator';
import {ROLES_KEY} from '../../auth/roles.decorator';
import {flattenCanonicalPermissionCatalog} from '@veyviz/shared/dist/domain/permission-catalog';
import {PolicyLocationReadV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import {PolicyLocationGatewayController} from './policy-location.controller';

describe('named policy location public routes',()=>{
  it.each([['save','alerts.response_policies.configure'],['read','alerts.response_policies.read'],['current','alerts.response_policies.read']] as const)
  ('requires the existing camera-scoped %s permission', (method,permission)=>{
    const handler=PolicyLocationGatewayController.prototype[method];
    expect(Reflect.getMetadata(PATH_METADATA,PolicyLocationGatewayController)).toBe('api/alerts/response-policy-locations');
    expect(Reflect.getMetadata(PATH_METADATA,handler)).toBe(method);expect(Reflect.getMetadata(METHOD_METADATA,handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PERMISSIONS_KEY,handler)).toEqual([permission]);expect(Reflect.getMetadata(ROLES_KEY,handler)).toEqual(['admin','viewer']);
    expect(flattenCanonicalPermissionCatalog()).toContain(permission);
  });
  it('rejects a caller-supplied human or service authorization envelope',()=>{
    for(const key of ['tenantId','actorId','actorType','allowedCameraIds','permissionId','internalToken','purpose'])
      expect(PolicyLocationReadV1Schema.safeParse({locationId:'east-exit',[key]:'spoofed'}).success).toBe(false);
  });
});

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  RedisAlertPublisherAuthorizationIntentV1Schema,
  RedisPublisherRenewExpiryV1Schema,
  type RedisPublisherRenewExpiryV1,
} from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  RedisPublisherCreateInput,
  RedisPublisherCreateSchema,
  RedisPublisherAlertAttachSchema,
  RedisPublisherAlertAttachInput,
} from '../../dto/redis-publisher.dto';
import { RedisPublishersService } from './redis-publishers.service';

@ApiTags('redis-publishers')
@Controller('api/redis-publishers')
export class RedisPublishersController {
  constructor(private readonly redisPublishers: RedisPublishersService) {}

  @Get()
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'List Redis external publisher access records' })
  list(@Tenant() tenantId: string) {
    return this.redisPublishers.list(tenantId);
  }

  @Post()
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Create Redis external publisher access' })
  create(
    @Body(new ZodValidationPipe(RedisPublisherCreateSchema))
    body: RedisPublisherCreateInput,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    if(body.alertServiceClientId&&(!req.user?.sub?.trim()||req.user.principalType!=='user'||req.user.tenantId!==tenantId))
      throw new UnauthorizedException('An authenticated tenant administrator is required');
    if(body.measurementServiceClientId&&(!req.user?.sub?.trim()||req.user.principalType&&req.user.principalType!=='user'||
      req.user.tenantId!==undefined&&req.user.tenantId!==tenantId))throw new UnauthorizedException('An authenticated tenant administrator is required');
    if(body.alertServiceClientId)return this.redisPublishers.create(tenantId,body,req.user?.sub,this.bearer(req));
    return this.redisPublishers.create(tenantId,body,req.user?.sub);
  }

  @Post('mapping-authorization')
  @HttpCode(200)
  async mappingAuthorization(@Body(new ZodValidationPipe(RedisAlertPublisherAuthorizationIntentV1Schema)) body:unknown,
    @Tenant() tenantId:string,@Req() req:Request & {user?:RequestUser},@Res({passthrough:true}) res:Response){
    res.setHeader('Cache-Control','no-store');
    return this.redisPublishers.mappingAuthorization(body,tenantId,req.user);
  }

  @Post(':publisherId/alert-mapping')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({summary:'Attach an existing tenant service client to a Redis alert publisher mapping'})
  attachAlertMapping(@Body(new ZodValidationPipe(RedisPublisherAlertAttachSchema)) body:RedisPublisherAlertAttachInput,
    @Tenant() tenantId:string,@Param('publisherId') publisherId:string,@Req() req:Request & {user?:RequestUser}){
    if(!req.user?.sub?.trim()||req.user.principalType!=='user'||req.user.tenantId!==tenantId)
      throw new UnauthorizedException('An authenticated tenant administrator is required');
    return this.redisPublishers.attachAlertMapping(tenantId,publisherId,body,req.user.sub,this.bearer(req));
  }

  private bearer(req:Request):string {
    const value=req.headers.authorization;
    if(typeof value!=='string'||!/^Bearer [^\s]+$/.test(value)||value.length>8192)throw new UnauthorizedException('Human authorization unavailable');
    return value.slice(7);
  }

  @Get('acl-fragment')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Build active Redis external publisher ACL fragment',
  })
  aclFragment(@Tenant() tenantId: string) {
    return this.redisPublishers.aclFragment(tenantId);
  }

  @Get('ca-certificate')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Download Redis external publisher CA certificate' })
  caCertificate(@Tenant() tenantId: string) {
    return this.redisPublishers.caCertificate(tenantId);
  }

  @Get('runtime-status')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Read Redis external publisher runtime readiness' })
  runtimeStatus(@Tenant() tenantId: string) {
    return this.redisPublishers.runtimeStatus(tenantId);
  }

  @Get(':publisherId')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Read Redis external publisher access' })
  get(@Tenant() tenantId: string, @Param('publisherId') publisherId: string) {
    return this.redisPublishers.get(tenantId, publisherId);
  }

  @Post(':publisherId/rotate-password')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Rotate Redis external publisher password' })
  rotatePassword(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.redisPublishers.rotatePassword(
      tenantId,
      publisherId,
      req.user?.sub,
    );
  }

  @Post(':publisherId/revoke')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Revoke Redis external publisher access' })
  revoke(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.redisPublishers.revoke(tenantId, publisherId, req.user?.sub);
  }

  @Post(':publisherId/reactivate')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Reactivate Redis external publisher access' })
  reactivate(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.redisPublishers.reactivate(
      tenantId,
      publisherId,
      req.user?.sub,
    );
  }

  @Post(':publisherId/renew-expiry')
  @HttpCode(200)
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Extend an active Redis external publisher expiry' })
  renewExpiry(
    @Body(new ZodValidationPipe(RedisPublisherRenewExpiryV1Schema)) body: RedisPublisherRenewExpiryV1,
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    if (!req.user?.sub?.trim() || req.user.principalType !== 'user' || req.user.tenantId !== tenantId) {
      throw new UnauthorizedException('An authenticated tenant administrator is required');
    }
    return this.redisPublishers.renewExpiry(tenantId, publisherId, body, req.user.sub, this.bearer(req));
  }

  @Delete(':publisherId')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Delete Redis external publisher access' })
  delete(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.redisPublishers.delete(tenantId, publisherId, req.user?.sub);
  }

  @Get(':publisherId/handoff')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Read safe Redis external publisher handoff metadata',
  })
  handoff(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
  ) {
    return this.redisPublishers.handoff(tenantId, publisherId);
  }

  @Get(':publisherId/runtime-status')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({
    summary: 'Read one Redis external publisher runtime readiness',
  })
  publisherRuntimeStatus(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
  ) {
    return this.redisPublishers.runtimeStatus(tenantId, publisherId);
  }

  @Post(':publisherId/canary')
  @Roles('admin')
  @RequirePermission('topology.service_identity.configure')
  @ApiOperation({ summary: 'Run a safe Redis external publisher canary check' })
  canary(
    @Tenant() tenantId: string,
    @Param('publisherId') publisherId: string,
    @Body() body: Record<string, unknown> = {},
  ) {
    return this.redisPublishers.canary(tenantId, publisherId, body);
  }
}

import { Body, Controller, Get, Headers, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { DeviceMtlsGuard } from '../../../auth/device-mtls.guard';
import type { RequestUser } from '../../../auth/types';
import { HistoricalDeviceSessionsService } from './historical-device-sessions.service';

/** Machine ingress stays separate from the human playback controls. Source JWS is also checked by the owner. */
@Controller('api/device/recording-historical')
@UseGuards(DeviceMtlsGuard)
@Throttle({ default: { limit: 120, ttl: 60_000 } })
export class HistoricalDeviceSessionsController {
  constructor(private readonly sessions: HistoricalDeviceSessionsService) {}
  @Post('capabilities')
  advertise(@Req() request: Request & { user?: RequestUser }, @Body() input: unknown) { return this.sessions.advertise(request.user, input); }
  @Post('acknowledgements')
  acknowledge(@Req() request: Request & { user?: RequestUser }, @Body() input: unknown) { return this.sessions.acknowledge(request.user, input); }
  @Get('commands')
  commands(@Req() request: Request & { user?: RequestUser }, @Headers('x-veyviz-source-proof') proof: string | undefined) { return this.sessions.commands(request.user, proof); }
}

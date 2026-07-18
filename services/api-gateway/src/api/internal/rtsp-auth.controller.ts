import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { RtspAuthService } from '../../services/rtsp-auth.service';

@ApiTags('internal')
@Controller('/api/internal/rtsp-auth')
export class RtspAuthInternalController {
  constructor(private readonly rtspAuth: RtspAuthService) {}

  @Get('jwks.json')
  async jwks() {
    return this.rtspAuth.getJwks();
  }

  @Post('mediamtx')
  @SkipThrottle({ default: true })
  async mediamtxAuth(@Body() body: Record<string, unknown>) {
    return this.rtspAuth.authorizeMediamtxHttpCallback(body);
  }
}

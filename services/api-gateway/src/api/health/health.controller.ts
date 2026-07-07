import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('health')
@Controller()
export class HealthController {
  @Get('api/health')
  getHealth() {
    return { ok: true, time: Date.now() };
  }

  @Get('api/healthz')
  getLegacyHealth() {
    return { ok: true, time: Date.now() };
  }
}

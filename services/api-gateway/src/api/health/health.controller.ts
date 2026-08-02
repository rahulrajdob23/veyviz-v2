import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('health')
@Controller()
export class HealthController {
  // `/api/healthz` is what the Kubernetes probes and the runtime smoke checks
  // call. `/api/health` answers identically and is kept because callers older
  // than the probe rename still use it; an architecture gate pins it in place.
  @Get('api/healthz')
  getHealth() {
    return { ok: true, time: Date.now() };
  }

  @Get('api/health')
  getCompatibilityHealth() {
    return { ok: true, time: Date.now() };
  }
}

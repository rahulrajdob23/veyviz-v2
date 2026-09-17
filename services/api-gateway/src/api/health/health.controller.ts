import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GatewayHealthController } from '../../health/gateway-health.controller';

@ApiTags('health')
@Controller()
export class HealthController {
  // Constructed rather than injected: GatewayHealthController takes no constructor
  // dependencies - it reads process.env and opens its own RPC clients per call - and it is
  // registered in a different module. Injecting it would mean editing api-domain.module.ts
  // to add a provider for a class that has no state to share.
  private readonly gatewayHealth = new GatewayHealthController();

  // `/api/healthz` is what the Kubernetes probes and the runtime smoke checks
  // call. `/api/health` answers identically and is kept because callers older
  // than the probe rename still use it; an architecture gate pins it in place.
  //
  // These two stay UNCONDITIONALLY 200 on purpose. A Kubernetes probe hangs off
  // them, so making them answer for a downstream service would restart the
  // gateway every time reports got sick - a cascade, not a diagnosis.
  @Get('api/healthz')
  getHealth() {
    return { ok: true, time: Date.now() };
  }

  @Get('api/health')
  getCompatibilityHealth() {
    return { ok: true, time: Date.now() };
  }

  /**
   * T4-10. The post-deploy smoke read `/api/healthz` and therefore always got yes,
   * so deploy verification passed over a `fail` on any service's deep surface -
   * the same "green over a dead component" hole the Helm layer just closed.
   *
   * This path carries no probe, so it is allowed to say no: 503 when a REQUIRED
   * deep check has failed, 200 when everything is pass or merely warn. Degraded
   * is not dead and must not red a rollout; dead must not read as green. It sits
   * under `/api`, which the public ingress already routes to the gateway, so no
   * chart change is needed to make the smoke able to see it. The body carries the
   * failing check names and reason codes only - no tenant data, no metadata.
   */
  @Get('api/healthz/deep')
  async getDeepHealth(@Res({ passthrough: true }) response: Response) {
    const summary = await this.gatewayHealth.publicDeepSummary();
    response.status(summary.status === 'fail' ? 503 : 200);
    return summary;
  }
}

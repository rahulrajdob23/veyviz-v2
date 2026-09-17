import {
  Body,
  type CanActivate,
  Controller,
  Get,
  Header,
  NotFoundException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  MobileV1AuthCodeInput,
  MobileV1AuthCodeSchema,
  MobileV1AuthConfigQuery,
  MobileV1AuthConfigQuerySchema,
  MobileV1AuthLoginInput,
  MobileV1AuthLoginSchema,
  MobileV1AuthRefreshInput,
  MobileV1AuthRefreshSchema,
  MobileV1NativeCredentialInput,
  MobileV1NativeCredentialSchema,
  MobileV1LogoutInput,
  MobileV1LogoutSchema,
  MobileV1TenantDiscoveryInput,
  MobileV1TenantDiscoverySchema,
} from '@veyviz/contracts';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { mobileEnvelope, type MobileRequest } from './mobile-api-foundation';
import { MobileAvailabilityGuard } from './mobile-availability.guard';
import { MobileAuthService } from './mobile-auth.service';

const mobileDiscoveryAvailabilityGuard: CanActivate = {
  canActivate() {
    const mobileEnabled =
      String(process.env.MOBILE_API_V1_ENABLED ?? '')
        .trim()
        .toLowerCase() === 'true';
    const hasEnabledTenant = String(
      process.env.MOBILE_API_V1_ALLOWED_TENANTS ?? '',
    )
      .split(',')
      .some((tenantId) => tenantId.trim());
    if (!mobileEnabled || !hasEnabledTenant) {
      throw new NotFoundException('mobile_api_unavailable');
    }
    return true;
  },
};

const internalNativeCredentialGuard: CanActivate = {
  canActivate() {
    const routeEnabled =
      String(process.env.MOBILE_INTERNAL_NATIVE_CREDENTIAL_ROUTE_ENABLED ?? '')
        .trim()
        .toLowerCase() === 'true';
    const brokerEnabled =
      String(process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED ?? '')
        .trim()
        .toLowerCase() === 'true';
    if (!routeEnabled || !brokerEnabled) {
      throw new NotFoundException('mobile_auth_route_unavailable');
    }
    return true;
  },
};

@ApiTags('mobile-auth')
@Controller('api/mobile/v1/auth')
export class MobileAuthController {
  constructor(private readonly mobileAuth: MobileAuthService) {}

  @Get('config')
  @UseGuards(MobileAvailabilityGuard)
  @Header('Cache-Control', 'public, max-age=60')
  async config(
    @Query(new ZodValidationPipe(MobileV1AuthConfigQuerySchema))
    query: MobileV1AuthConfigQuery,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(await this.mobileAuth.config(query.tenantId), req);
  }

  @Post('config')
  @UseGuards(mobileDiscoveryAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async discoverTenants(
    @Body(new ZodValidationPipe(MobileV1TenantDiscoverySchema))
    body: MobileV1TenantDiscoveryInput,
    @Req() req: MobileRequest,
  ) {
    // Destructured OUT of `data` on purpose: an incomplete search is a fact about this pod's
    // control-plane read, not a field of the discovery contract. It rides `meta.warnings`, the
    // channel the mobile dashboard read already ships, so the wire shape the phone parses is
    // byte-for-byte what it was.
    const { warnings, ...data } = await this.mobileAuth.discoverTenants(body);
    return mobileEnvelope(data, req, { warnings });
  }

  @Post('exchange')
  @UseGuards(MobileAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async exchange(
    @Body(new ZodValidationPipe(MobileV1AuthCodeSchema))
    body: MobileV1AuthCodeInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(await this.mobileAuth.exchangeCode(body), req);
  }

  @Post('login-internal')
  @UseGuards(MobileAvailabilityGuard, internalNativeCredentialGuard)
  @Header('Cache-Control', 'no-store')
  async internalLogin(
    @Body(new ZodValidationPipe(MobileV1NativeCredentialSchema))
    body: MobileV1NativeCredentialInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileAuth.loginWithCredentials(body),
      req,
    );
  }

  // The one sign-in endpoint the product app is allowed to post to (AUTH-001).
  // It takes either body shape; `login()` picks the flow from the body.
  @Post('login')
  @UseGuards(MobileAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async login(
    @Body(new ZodValidationPipe(MobileV1AuthLoginSchema))
    body: MobileV1AuthLoginInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(await this.mobileAuth.login(body), req);
  }

  @Post('refresh')
  @UseGuards(MobileAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async refresh(
    @Body(new ZodValidationPipe(MobileV1AuthRefreshSchema))
    body: MobileV1AuthRefreshInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(await this.mobileAuth.refresh(body), req);
  }

  @Post('logout')
  @UseGuards(MobileAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async logout(
    @Body(new ZodValidationPipe(MobileV1LogoutSchema))
    body: MobileV1LogoutInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(await this.mobileAuth.logout(body, req.user), req);
  }
}

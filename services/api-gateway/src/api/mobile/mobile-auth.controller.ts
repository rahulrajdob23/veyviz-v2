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
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { mobileEnvelope } from './mobile-api-foundation';
import { MobileAvailabilityGuard } from './mobile-availability.guard';
import { MobileAuthService } from './mobile-auth.service';

type MobileRequest = Request & { id?: string; user?: RequestUser };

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
  config(
    @Query(new ZodValidationPipe(MobileV1AuthConfigQuerySchema))
    query: MobileV1AuthConfigQuery,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(this.mobileAuth.config(query.tenantId), req);
  }

  @Post('config')
  @UseGuards(mobileDiscoveryAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async discoverTenants(
    @Body(new ZodValidationPipe(MobileV1TenantDiscoverySchema))
    body: MobileV1TenantDiscoveryInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(await this.mobileAuth.discoverTenants(body), req);
  }

  @Post('exchange')
  @UseGuards(MobileAvailabilityGuard)
  @Header('Cache-Control', 'no-store')
  async exchange(
    @Body(new ZodValidationPipe(MobileV1AuthCodeSchema))
    body: MobileV1AuthCodeInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileAuth.exchangeAuthorizationCode(body),
      req,
    );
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
      await this.mobileAuth.loginWithNativeCredential(body),
      req,
    );
  }

  // Compatibility route retained for existing accepted clients.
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

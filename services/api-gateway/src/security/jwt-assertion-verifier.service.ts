import { Injectable } from '@nestjs/common';
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  errors as joseErrors,
  jwtVerify,
  type JWTPayload,
} from 'jose';

export type JwtAssertionFailureReason =
  | 'malformed_token'
  | 'unsigned_token'
  | 'wrong_algorithm'
  | 'wrong_token_type'
  | 'invalid_signature'
  | 'claims_validation_failed'
  | 'token_expired'
  | 'verification_failed';

export type JwtAssertionVerificationResult =
  | {
      ok: true;
      payload: JWTPayload;
      protectedHeaderAlg: string;
    }
  | {
      ok: false;
      reason: JwtAssertionFailureReason;
      detail: string;
      protectedHeaderAlg?: string;
    };

export type JwtAssertionVerificationInput = {
  token: string;
  issuer: string;
  audience: string;
  jwksUrl: string;
  allowedAlgorithms: string[];
  expectedTokenUse?: 'access' | 'id';
};

@Injectable()
export class JwtAssertionVerifierService {
  private readonly jwksByUrl = new Map<
    string,
    ReturnType<typeof createRemoteJWKSet>
  >();

  async verifyAssertion(
    input: JwtAssertionVerificationInput,
  ): Promise<JwtAssertionVerificationResult> {
    const token = input.token?.trim();
    if (!token || token.split('.').length !== 3) {
      return {
        ok: false,
        reason: 'malformed_token',
        detail: 'token must use compact JWT structure with three segments',
      };
    }

    let protectedHeaderAlg = '';
    try {
      const header = decodeProtectedHeader(token);
      protectedHeaderAlg =
        typeof header?.alg === 'string' ? header.alg.trim() : '';
    } catch {
      return {
        ok: false,
        reason: 'malformed_token',
        detail: 'unable to parse JWT protected header',
      };
    }

    if (!protectedHeaderAlg || protectedHeaderAlg.toLowerCase() === 'none') {
      return {
        ok: false,
        reason: 'unsigned_token',
        detail: 'unsigned JWT assertions are rejected',
        protectedHeaderAlg,
      };
    }

    if (!input.allowedAlgorithms.includes(protectedHeaderAlg)) {
      return {
        ok: false,
        reason: 'wrong_algorithm',
        detail: `algorithm ${protectedHeaderAlg} is not allowlisted`,
        protectedHeaderAlg,
      };
    }

    try {
      const jwks = this.resolveJwks(input.jwksUrl);
      const verified = await jwtVerify(token, jwks, {
        issuer: input.issuer,
        audience: input.audience,
        algorithms: input.allowedAlgorithms,
      });
      const tokenUseError = this.validateTokenUse(
        verified.payload,
        input.expectedTokenUse ?? 'access',
      );
      if (tokenUseError) {
        return {
          ok: false,
          reason: 'wrong_token_type',
          detail: tokenUseError,
          protectedHeaderAlg,
        };
      }

      return {
        ok: true,
        payload: verified.payload,
        protectedHeaderAlg,
      };
    } catch (error) {
      return {
        ok: false,
        reason: this.mapJoseError(error),
        detail: error instanceof Error ? error.message : String(error),
        protectedHeaderAlg,
      };
    }
  }

  private resolveJwks(jwksUrl: string): ReturnType<typeof createRemoteJWKSet> {
    const normalized = jwksUrl.trim();
    const cached = this.jwksByUrl.get(normalized);
    if (cached) {
      return cached;
    }
    const jwks = createRemoteJWKSet(new URL(normalized));
    this.jwksByUrl.set(normalized, jwks);
    return jwks;
  }

  private mapJoseError(error: unknown): JwtAssertionFailureReason {
    if (error instanceof joseErrors.JWSSignatureVerificationFailed) {
      return 'invalid_signature';
    }
    if (error instanceof joseErrors.JWTExpired) {
      return 'token_expired';
    }
    if (error instanceof joseErrors.JWTClaimValidationFailed) {
      return 'claims_validation_failed';
    }
    if (error instanceof joseErrors.JWTInvalid) {
      return 'malformed_token';
    }
    const message = (
      error instanceof Error ? error.message : String(error)
    ).toLowerCase();
    if (message.includes('signature')) {
      return 'invalid_signature';
    }
    return 'verification_failed';
  }

  private validateTokenUse(
    payload: JWTPayload,
    expectedTokenUse: 'access' | 'id',
  ): string | null {
    const tokenType =
      typeof payload.typ === 'string' ? payload.typ.trim().toLowerCase() : '';

    if (expectedTokenUse === 'access') {
      if (tokenType && ['id', 'id_token'].includes(tokenType)) {
        return 'resource server accepts access tokens only';
      }
      const hasAccessTokenCharacteristics =
        typeof payload.scope === 'string' ||
        this.isObject(payload.realm_access) ||
        this.isObject(payload.resource_access);
      if (!hasAccessTokenCharacteristics) {
        return 'token is missing access-token claims';
      }
      return null;
    }

    if (tokenType && ['bearer', 'at+jwt', 'access_token'].includes(tokenType)) {
      return 'identity flow requires an ID token rather than an access token';
    }
    return null;
  }

  private isObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }
}

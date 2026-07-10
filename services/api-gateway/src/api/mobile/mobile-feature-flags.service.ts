import { Injectable } from '@nestjs/common';
import { throwMobileDisabled } from './mobile-api-foundation';

const MOBILE_FLAGS = [
  'MOBILE_API_V1_ENABLED',
  'MOBILE_PUSH_ENABLED',
  'MOBILE_STREAM_TOKEN_ENABLED',
  'MOBILE_RECORDING_EXPORT_ENABLED',
  'MOBILE_LNPR_ENABLED',
  'MOBILE_OCCUPANCY_ANALYTICS_ENABLED',
  'MOBILE_OPERATIONS_ANALYTICS_ENABLED',
] as const;

export type MobileFlagName = (typeof MOBILE_FLAGS)[number];

@Injectable()
export class MobileFeatureFlagsService {
  assertApiEnabled(tenantId?: string, requestId?: string) {
    if (!this.isMobileApiEnabledForTenant(tenantId)) {
      throwMobileDisabled(requestId);
    }
  }

  appConfig(tenantId?: string) {
    return {
      minimumSupportedVersion: process.env.MOBILE_MIN_SUPPORTED_VERSION?.trim() || '1.0.0',
      latestRecommendedVersion:
        process.env.MOBILE_LATEST_RECOMMENDED_VERSION?.trim() || '1.0.0',
      maintenanceMode: readBoolean(process.env.MOBILE_MAINTENANCE_MODE),
      supportUrl: process.env.MOBILE_SUPPORT_URL?.trim() || undefined,
      privacyUrl: process.env.MOBILE_PRIVACY_URL?.trim() || undefined,
      featureFlags: this.publicFlags(tenantId),
    };
  }

  publicFlags(tenantId?: string) {
    return {
      mobileApiV1: this.isMobileApiEnabledForTenant(tenantId),
      push: this.isEnabled('MOBILE_PUSH_ENABLED'),
      streamToken: this.isEnabled('MOBILE_STREAM_TOKEN_ENABLED'),
      recordingExport: this.isEnabled('MOBILE_RECORDING_EXPORT_ENABLED'),
      lnpr: this.isEnabled('MOBILE_LNPR_ENABLED'),
      occupancyAnalytics: this.isEnabled('MOBILE_OCCUPANCY_ANALYTICS_ENABLED'),
      operationsAnalytics: this.isEnabled('MOBILE_OPERATIONS_ANALYTICS_ENABLED'),
    };
  }

  isEnabled(flag: MobileFlagName) {
    return readBoolean(process.env[flag]);
  }

  isMobileApiEnabledForTenant(tenantId?: string) {
    if (!this.isEnabled('MOBILE_API_V1_ENABLED')) {
      return false;
    }
    const allowedTenants = parseCsv(process.env.MOBILE_API_V1_ALLOWED_TENANTS);
    if (allowedTenants.length === 0 || allowedTenants.includes('*')) {
      return true;
    }
    const normalizedTenant = tenantId?.trim();
    return Boolean(normalizedTenant && allowedTenants.includes(normalizedTenant));
  }
}

function readBoolean(value?: string) {
  const normalized = value?.trim().toLowerCase();
  return (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'yes' ||
    normalized === 'on'
  );
}

function parseCsv(value?: string) {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}


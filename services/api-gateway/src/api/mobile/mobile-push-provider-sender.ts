import { ServiceUnavailableException } from '@nestjs/common';

export type MobilePushProvider = 'fcm' | 'apns';

export type MobilePushProviderSenderInput = {
  provider: MobilePushProvider;
  token: string;
  payload: {
    title?: string;
    body?: string;
    data: Record<string, string>;
  };
};

type MobilePushProviderTransport = {
  send(input: {
    url: string;
    method: 'POST';
    headers: Record<string, string>;
    body: string;
  }): Promise<{ status: number; body?: string }>;
};

type MobilePushProviderSenderOptions = {
  fcmProjectId?: string;
  fcmBearerToken?: string;
  apnsBundleId?: string;
  apnsBearerToken?: string;
  transport?: MobilePushProviderTransport;
};

export class MobilePushProviderSender {
  private readonly fcmProjectId?: string;
  private readonly fcmBearerToken?: string;
  private readonly apnsBundleId?: string;
  private readonly apnsBearerToken?: string;
  private readonly transport: MobilePushProviderTransport;

  constructor(options: MobilePushProviderSenderOptions) {
    this.fcmProjectId = normalize(options.fcmProjectId);
    this.fcmBearerToken = normalize(options.fcmBearerToken);
    this.apnsBundleId = normalize(options.apnsBundleId);
    this.apnsBearerToken = normalize(options.apnsBearerToken);
    this.transport = options.transport ?? defaultTransport;
  }

  async send(input: MobilePushProviderSenderInput): Promise<void> {
    const request = this.buildRequest(input);
    const response = await this.transport.send(request);
    if (response.status < 200 || response.status >= 300) {
      throw new ServiceUnavailableException(
        `Mobile push provider ${input.provider} failed with ${response.status}: ${safeProviderError(response.body)}`,
      );
    }
  }

  buildRequest(input: MobilePushProviderSenderInput) {
    const token = normalize(input.token);
    if (!token) {
      throw new ServiceUnavailableException('mobile push recipient token is missing');
    }
    if (input.provider === 'fcm') {
      return this.buildFcmRequest(token, input.payload);
    }
    return this.buildApnsRequest(token, input.payload);
  }

  private buildFcmRequest(
    token: string,
    payload: MobilePushProviderSenderInput['payload'],
  ) {
    if (!this.fcmProjectId || !this.fcmBearerToken) {
      throw new ServiceUnavailableException('mobile FCM provider credentials are not configured');
    }
    return {
      url: `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.fcmProjectId)}/messages:send`,
      method: 'POST' as const,
      headers: {
        authorization: `Bearer ${this.fcmBearerToken}`,
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: notificationPayload(payload),
          data: stringData(payload.data),
        },
      }),
    };
  }

  private buildApnsRequest(
    token: string,
    payload: MobilePushProviderSenderInput['payload'],
  ) {
    if (!this.apnsBundleId || !this.apnsBearerToken) {
      throw new ServiceUnavailableException('mobile APNs provider credentials are not configured');
    }
    return {
      url: `https://api.push.apple.com/3/device/${encodeURIComponent(token)}`,
      method: 'POST' as const,
      headers: {
        authorization: `bearer ${this.apnsBearerToken}`,
        'apns-push-type': 'alert',
        'apns-topic': this.apnsBundleId,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        aps: {
          alert: notificationPayload(payload),
          sound: 'default',
        },
        data: stringData(payload.data),
      }),
    };
  }
}

export function createMobilePushProviderSenderFromEnv(
  options: { transport?: MobilePushProviderTransport; env?: NodeJS.ProcessEnv } = {},
) {
  const env = options.env ?? process.env;
  if (env.MOBILE_PUSH_PROVIDER_SENDER_ENABLED?.trim().toLowerCase() !== 'true') {
    return undefined;
  }
  return new MobilePushProviderSender({
    fcmProjectId: env.MOBILE_FCM_PROJECT_ID,
    fcmBearerToken: env.MOBILE_FCM_BEARER_TOKEN,
    apnsBundleId: env.MOBILE_APNS_BUNDLE_ID,
    apnsBearerToken: env.MOBILE_APNS_PROVIDER_TOKEN,
    transport: options.transport,
  });
}

const defaultTransport: MobilePushProviderTransport = {
  async send(input) {
    const response = await fetch(input.url, {
      method: input.method,
      headers: input.headers,
      body: input.body,
    });
    return {
      status: response.status,
      body: await response.text().catch(() => undefined),
    };
  },
};

function notificationPayload(payload: MobilePushProviderSenderInput['payload']) {
  return {
    title: payload.title ?? 'Veyviz',
    body: payload.body ?? '',
  };
}

function stringData(data: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, String(value ?? '')]),
  );
}

function normalize(value: string | undefined) {
  return value?.trim() || undefined;
}

function safeProviderError(value: string | undefined) {
  return (value ?? '')
    .replace(/bearer\s+\S+/gi, 'bearer [redacted]')
    .replace(/token[\":= ]+[^\s\",}]+/gi, 'token=[redacted]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .slice(0, 160) || 'provider_error';
}
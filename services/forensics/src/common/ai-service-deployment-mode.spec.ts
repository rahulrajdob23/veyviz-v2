import { ServiceUnavailableException } from '@nestjs/common';
import { configuredForensicsDispatchTarget, forensicsAiInboxEnabled } from './ai-service-deployment-mode';

describe('Forensics AI service deployment mode', () => {
  const originalEnv = { ...process.env };
  afterEach(() => { process.env = { ...originalEnv }; });

  it('defaults to the durable inbox and MQTT wake path without optional flags', () => {
    delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
    delete process.env.FORENSICS_AI_INBOX_ENABLED;
    delete process.env.FORENSICS_DISPATCH_TARGET;
    expect(configuredForensicsDispatchTarget()).toBe('ai_inbox');
    expect(forensicsAiInboxEnabled()).toBe(true);
  });

  it('keeps processor and opt-in inbox routing in explicit cloud mode', () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    delete process.env.FORENSICS_DISPATCH_TARGET;
    expect(configuredForensicsDispatchTarget()).toBe('processor');
    process.env.FORENSICS_DISPATCH_TARGET = 'ai_inbox';
    delete process.env.FORENSICS_AI_INBOX_ENABLED;
    expect(() => configuredForensicsDispatchTarget()).toThrow(ServiceUnavailableException);
    process.env.FORENSICS_AI_INBOX_ENABLED = 'true';
    expect(configuredForensicsDispatchTarget()).toBe('ai_inbox');
  });

  it('fails closed for an invalid deployment mode', () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'localish';
    expect(() => configuredForensicsDispatchTarget()).toThrow(ServiceUnavailableException);
    expect(() => forensicsAiInboxEnabled()).toThrow(ServiceUnavailableException);
  });
});

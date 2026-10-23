import { ServiceUnavailableException } from '@nestjs/common';
import { resolveAiServiceDeploymentMode } from '@veyviz/contracts';

export function aiServiceDeploymentMode(): 'on_premise' | 'cloud' {
  try {
    return resolveAiServiceDeploymentMode(process.env.AI_SERVICE_DEPLOYMENT_MODE);
  } catch {
    throw new ServiceUnavailableException('AI service deployment mode is invalid');
  }
}

export function forensicsAiInboxEnabled(): boolean {
  return (
    aiServiceDeploymentMode() === 'on_premise' ||
    ['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? '')
  );
}

export function configuredForensicsDispatchTarget(): 'processor' | 'ai_inbox' {
  if (aiServiceDeploymentMode() === 'on_premise') return 'ai_inbox';
  const target = process.env.FORENSICS_DISPATCH_TARGET?.trim() || 'processor';
  if (target !== 'processor' && target !== 'ai_inbox')
    throw new ServiceUnavailableException('FORENSICS_DISPATCH_TARGET is invalid');
  if (target === 'ai_inbox' && !forensicsAiInboxEnabled())
    throw new ServiceUnavailableException('Forensics AI Inbox target is disabled');
  return target;
}

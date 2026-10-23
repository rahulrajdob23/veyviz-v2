export type AiServiceDeploymentMode = 'on_premise' | 'cloud';

/** An unset mode keeps external AI on the outbound notice-and-fetch path. */
export function resolveAiServiceDeploymentMode(raw?: string): AiServiceDeploymentMode {
  const mode = raw?.trim() || 'on_premise';
  if (mode !== 'on_premise' && mode !== 'cloud')
    throw new Error('AI_SERVICE_DEPLOYMENT_MODE must be on_premise or cloud');
  return mode;
}

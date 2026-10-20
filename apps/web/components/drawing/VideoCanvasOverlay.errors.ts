type DrawingRequestOperation = 'load' | 'capture' | 'save' | 'criteria' | 'publish';

const errorKeys = {
  load: 'calibrationLoadRecovery',
  capture: 'calibrationCaptureRecovery',
  save: 'calibrationSaveRecovery',
  criteria: 'calibrationCriteriaRecovery',
  publish: 'calibrationPublishRecovery',
} as const;

type DrawingErrorMessages = Record<(typeof errorKeys)[DrawingRequestOperation] | 'calibrationPublishPendingRecovery', string>;

// Backend messages are deliberately not inputs to operator-facing copy.
export function drawingRequestErrorMessage(
  operation: DrawingRequestOperation,
  messages: DrawingErrorMessages,
  publicationPending = false,
) {
  return messages[operation === 'publish' && publicationPending
    ? 'calibrationPublishPendingRecovery'
    : errorKeys[operation]];
}

import messages from '../../i18n/messages/en.json';
import { drawingRequestErrorMessage } from './VideoCanvasOverlay.errors';

const copy = messages.drawingTool.canvas;

it('gives each failed operation its own recovery without accepting backend text', () => {
  expect(drawingRequestErrorMessage('load', copy)).toContain('reselect the camera');
  expect(drawingRequestErrorMessage('capture', copy)).toContain('Wait for live video');
  expect(drawingRequestErrorMessage('save', copy)).toContain('try Save Draft again');
  expect(drawingRequestErrorMessage('criteria', copy)).toContain('Your entries are kept here');
  expect(drawingRequestErrorMessage('publish', copy)).toContain('Review the drawing and saved draft');
});

it('keeps an uncertain publication on the existing request recovery path', () => {
  const message = drawingRequestErrorMessage('publish', copy, true);
  expect(message).toContain('outcome is not confirmed');
  expect(message).toContain('Your draft is kept here');
  expect(message).toContain('retry the same request');
  expect(message).not.toBe(copy.calibrationPublishRecovery);
  expect(drawingRequestErrorMessage('save', copy, true)).toBe(copy.calibrationSaveRecovery);
});

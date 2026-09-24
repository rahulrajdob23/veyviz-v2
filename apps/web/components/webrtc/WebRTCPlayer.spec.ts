import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'WebRTCPlayer.tsx'), 'utf8');

describe('WebRTCPlayer stream failure status guard', () => {
  it('keeps cloud recovery alive after the startup target expires', () => {
    expect(source).toContain('export const STREAM_START_DEADLINE_MS = 15_000');
    expect(source).toContain('export const STREAM_CONNECT_ATTEMPT_MS = 3_000');
    expect(source).toContain('const startupDeadline = Date.now() + STREAM_START_DEADLINE_MS');
    expect(source).toContain(
      'const cloudRecoveryDeadline = Date.now() + CLOUD_RECOVERY_DEADLINE_MS',
    );
    expect(source).toContain('const postDeadline = cloudRecoveryDeadline');
    expect(source).toContain('attemptSignal(startupSignal, cloudRecoveryDeadline)');
    expect(source).toContain('scheduleStartupReconnect()');
    expect(source).toContain('WHEP_RETRY_INTERVAL_MS * 2 ** attempt');
  });

  it('does not report success until a usable decoded video frame exists', () => {
    expect(source).toContain("markFirstUsableFrame('decoded_frame')");
    expect(source).toContain('firstUsableFrame: true');
    expect(source).not.toContain('onConnected?.(true, { state: st })');
  });
  it.each([
    ['publisher_absent', 'Waiting for publisher'],
    ['publisher_disconnected', 'Publisher disconnected'],
    ['stream_source_offline', 'Stream source offline'],
    ['auth_failed', 'Stream authentication unavailable'],
    ['ticket_failed', 'Stream authentication unavailable'],
    ['media_server_unavailable', 'Media server unavailable'],
  ])('maps %s to the precise safe operator message', (classification, message) => {
    expect(source).toContain(`classified === '${classification}'`);
    expect(source).toContain(`return '${message}'`);
  });

  it('classifies WHEP HTTP failures without displaying raw response bodies', () => {
    expect(source).toContain('export function classifyWhepFailure');
    expect(source).toMatch(/status === 401 \|\| status === 403/u);
    expect(source).toMatch(/status === 404/u);
    expect(source).toMatch(/status === 502/u);
    expect(source).toContain('throw new Error(reasonText)');
    expect(source).not.toContain('throw new Error(responseText');
  });

  it('shows terminal status text without requiring debug overlays', () => {
    expect(source).toMatch(/\{isBad \? \(\s*<p/u);
    expect(source).not.toMatch(/\{STREAM_DEBUG_OVERLAYS && isBad \? \(\s*<p/u);
  });

  it('keeps browser playback variants separate from service-client HD_AI', () => {
    expect(source).toContain(
      "type PlaybackStreamPathSuffix = 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc'",
    );
    expect(source).not.toMatch(/type PlaybackStreamPathSuffix =[^\n]*hd_ai/u);
  });
});

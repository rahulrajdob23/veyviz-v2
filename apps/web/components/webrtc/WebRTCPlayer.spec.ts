import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'WebRTCPlayer.tsx'), 'utf8');

describe('WebRTCPlayer stream failure status guard', () => {
  it('bounds configured routes and refreshes stale server policy', () => {
    expect(source).toContain('export const STREAM_START_DEADLINE_MS = 15_000');
    expect(source).toContain('export const STREAM_CONNECT_ATTEMPT_MS = 3_000');
    expect(source).toContain('let startupDeadline = startedAt + STREAM_START_DEADLINE_MS');
    expect(source).toContain('runConfiguredViewerRoutes(deliveryPolicy, viewerVariant');
    expect(source).toContain('parseViewerDeliveryPolicy(payload.deliveryPolicy)');
    expect(source).not.toContain('CLOUD_RECOVERY_DEADLINE_MS');
    expect(source).toContain('invalidateLiveNetwork()');
    expect(source).toContain('const postDeadline = cloudRecoveryDeadline');
    expect(source).toContain('attemptSignal(startupSignal, cloudRecoveryDeadline)');
    expect(source).toContain('scheduleStartupReconnect()');
    expect(source).toContain('WHEP_RETRY_INTERVAL_MS * 2 ** attempt');
  });

  it('starts SD with no cloud publisher and acquires HD cloud demand only inside the selected cloud route', () => {
    expect(source).toContain('cloudActive: false');
    expect(source).toContain("const viewerVariant: ViewerVariant = sdPlayback ? 'sd' : 'hd_source'");
    expect(source).toContain("const cloudSuffix = (await changeCloudDemand(true)) ?? effectiveStreamPathSuffix");
    expect(source).toContain("await viewerHdLease.start(target, 'user_selected_hd', { owner: cloudDemandOwner, signal: cloudController.signal })");
    expect(source).toContain("void releaseCloudDemand().catch(() => undefined)");
    const grid = readFileSync(resolve(__dirname, '../live/live-grid.tsx'), 'utf8');
    expect(grid).not.toContain('viewerHdLease.start');
  });

  it('does not report success until a usable decoded video frame exists', () => {
    expect(source).toContain("markFirstUsableFrame('decoded_frame')");
    expect(source).toContain('firstUsableFrame: true');
    expect(source).not.toContain('onConnected?.(true, { state: st })');
  });

  it('captures attempt-owned cloud session cleanup before body or SDP awaits', () => {
    const capture = source.indexOf('cloudSessions.capture(res, whepUrl, streamToken');
    expect(capture).toBeGreaterThan(0);
    expect(capture).toBeLessThan(source.indexOf("await res.text().catch(() => '')"));
    expect(capture).toBeLessThan(source.indexOf("await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })"));
    expect(source).not.toContain('sessionUrlRef');
    expect(source).toContain("await viewerHdLease.stop('route_changed', target, cloudDemandOwner)");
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

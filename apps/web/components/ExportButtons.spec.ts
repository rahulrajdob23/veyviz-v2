import { exportAlertsCsv, exportAlertsJson } from '@/lib/alerts-export';

type CapturedDownload = {
  filename: string;
  type: string;
  text: string;
};

async function captureDownload(run: () => void): Promise<CapturedDownload | null> {
  const originalDocument = global.document;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  let capturedBlob: Blob | null = null;
  let capturedAnchor: { href: string; download: string; clicks: number } | null = null;

  Object.defineProperty(global, 'document', {
    configurable: true,
    value: {
      body: { appendChild() {} },
      createElement(tag: string) {
        if (tag !== 'a') {
          throw new Error(`Unexpected element ${tag}`);
        }
        capturedAnchor = {
          href: '',
          download: '',
          clicks: 0,
        };
        return {
          set href(value: string) {
            if (capturedAnchor) capturedAnchor.href = value;
          },
          get href() {
            return capturedAnchor?.href ?? '';
          },
          set download(value: string) {
            if (capturedAnchor) capturedAnchor.download = value;
          },
          get download() {
            return capturedAnchor?.download ?? '';
          },
          click() {
            if (capturedAnchor) capturedAnchor.clicks += 1;
          },
          remove() {},
        };
      },
    },
  });
  URL.createObjectURL = jest.fn((blob: Blob) => {
    capturedBlob = blob;
    return 'blob:veyviz-export';
  });
  URL.revokeObjectURL = jest.fn();

  try {
    run();
    if (!capturedBlob || !capturedAnchor) {
      return null;
    }
    return {
      filename: capturedAnchor.download,
      type: capturedBlob.type,
      text: await capturedBlob.text(),
    };
  } finally {
    Object.defineProperty(global, 'document', {
      configurable: true,
      value: originalDocument,
    });
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
  }
}

describe('ExportButtons helpers', () => {
  it('exports alert CSV rows in visible order while stripping direct media read URLs', async () => {
    const download = await captureDownload(() =>
      exportAlertsCsv([
        {
          ts: 2000,
          cameraId: 'cam-b',
          type: 'custom,"quoted"',
          severity: 'high',
          alertTags: ['Watchlist', 'VIP entrance'],
          watchlistPersonId: 'person-2',
          snapshotUrl: 'https://example.test/b.jpg',
        },
        {
          ts: 1000,
          cameraId: 'cam-a',
          type: 'intrusion',
          severity: 'low',
          alertTags: ['Restricted vehicle'],
          watchlistPersonId: 'person-1',
          snapshotUrl: 'https://example.test/a.jpg',
        },
      ]),
    );

    expect(download).not.toBeNull();
    expect(download?.filename).toMatch(/^alerts_\d+\.csv$/);
    expect(download?.type).toBe('text/csv');
    expect(download?.text.split(/\r?\n/)).toEqual([
      'ts,cameraId,type,category,severity,alertTags,watchlistPersonId,snapshotUrl,aiRuleId,aiRuleName,aiRuleIntent,aiRuleGeometryId,aiRuleCalibrationVersion,aiRuleCriteriaHash,aiRuleCriteriaSummary,aiRuleQueueDepth,aiRuleOccupancy,aiRuleSubjectCount',
      '"2000","cam-b","custom,""quoted""","","high","Watchlist; VIP entrance","person-2","","","","","","","","","","",""',
      '"1000","cam-a","intrusion","","low","Restricted vehicle","person-1","","","","","","","","","","",""',
    ]);
    expect(download?.text).not.toContain('https://example.test');
  });

  it('exports AI-rule queue breach taxonomy and provenance columns', async () => {
    const download = await captureDownload(() =>
      exportAlertsCsv([
        {
          ts: 4000,
          cameraId: 'cam-queue-1',
          type: 'ai_rule_queue_threshold',
          category: 'operational',
          severity: 'high',
          alertTags: ['Queue breach', 'Lobby'],
          aiRuleId: 'rule_queue_1',
          aiRuleName: 'Lobby queue breach',
          aiRuleIntent: 'queue_zone',
          aiRuleGeometryId: 'cal_poly_queue_1',
          aiRuleCalibrationVersion: 12,
          aiRuleCriteriaHash:
            'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          aiRuleCriteriaSummary: 'queueDepth >= 10',
          aiRuleQueueDepth: 12,
          aiRuleOccupancy: 18,
          aiRuleSubjectCount: 12,
        },
      ]),
    );

    expect(download?.text.split(/\r?\n/)).toEqual([
      'ts,cameraId,type,category,severity,alertTags,watchlistPersonId,snapshotUrl,aiRuleId,aiRuleName,aiRuleIntent,aiRuleGeometryId,aiRuleCalibrationVersion,aiRuleCriteriaHash,aiRuleCriteriaSummary,aiRuleQueueDepth,aiRuleOccupancy,aiRuleSubjectCount',
      '"4000","cam-queue-1","ai_rule_queue_threshold","operational","high","Queue breach; Lobby","","","rule_queue_1","Lobby queue breach","queue_zone","cal_poly_queue_1","12","sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","queueDepth >= 10","12","18","12"',
    ]);
  });

  it('does not create an empty CSV download when there are no visible rows', async () => {
    const download = await captureDownload(() => exportAlertsCsv([]));

    expect(download).toBeNull();
  });

  it('exports scoped JSON rows while stripping direct snapshot and recording read URLs', async () => {
    const rows = [
      {
        ts: 3000,
        cameraId: 'cam-tenant-a',
        type: 'suspicious_object',
        severity: 'critical',
        watchlistPersonId: 'person-a',
        snapshotUrl: 'https://example.test/a.jpg',
        alertRecordingUrl: 'https://example.test/a.mp4?X-Goog-Signature=secret',
      },
    ];

    const download = await captureDownload(() => exportAlertsJson(rows));

    expect(download?.filename).toMatch(/^alerts_\d+\.json$/);
    expect(download?.type).toBe('application/json');
    expect(JSON.parse(download?.text ?? '')).toEqual([
      {
        ts: 3000,
        cameraId: 'cam-tenant-a',
        type: 'suspicious_object',
        severity: 'critical',
        watchlistPersonId: 'person-a',
      },
    ]);
    expect(download?.text).not.toContain('example.test');
    expect(download?.text).not.toContain('X-Goog-Signature');
  });
});

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ReportsService } from './reports.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('ReportsService delivery proofs', () => {
  it('forwards the report retry key to the owner without generating a new key', async () => {
    const send = jest.fn().mockReturnValue(of({ reportId: 'report-1' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new ReportsService({ currentLocale: () => 'en' } as never);
    await service.run('tenant-a', {
      idempotencyKey: 'retry-report-123',
      email: false,
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'reports.run' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        idempotencyKey: 'retry-report-123',
      }),
    );
  });
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('returns only sanitized, masked delivery proof fields', async () => {
    const recipientHash = `sha256:${'b'.repeat(64)}`;
    const send = jest.fn().mockReturnValue(
      of({
        data: [
          {
            id: 'job-1',
            tenantId: 'tenant-a',
            sourceDomain: 'reports',
            sourceId: 'report-run-1',
            recipient: 'Owner@example.com',
            recipientHash,
            recipientMasked: 'Owner@example.com',
            channel: 'email',
            provider: 'smtp',
            status: 'sent',
            providerMessageId: 'smtp-report-1',
            attemptCount: 1,
            acceptedAt: '2026-07-10T10:00:00.000Z',
            failureReason:
              'Previous error for Owner@example.com token="provider-token"',
            payload: {
              to: 'Owner@example.com',
              attachments: [{ contentBase64: 'large-pdf-payload' }],
            },
            payloadSummary: {
              signedUrl:
                'https://storage.googleapis.com/reports/file.pdf?GoogleAccessId=signer',
            },
            providerRawResponse: { apiKey: 'provider-secret' },
            smtpPassword: 'smtp-secret',
          },
        ],
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new ReportsService({
      currentLocale: jest.fn().mockReturnValue('en'),
    } as never);

    const response = await service.listDeliveries('tenant-a', {
      sourceId: 'report-run-1',
    });

    expect(response).toEqual({
      data: [
        {
          id: 'job-1',
          tenantId: 'tenant-a',
          sourceDomain: 'reports',
          sourceId: 'report-run-1',
          channel: 'email',
          provider: 'smtp',
          status: 'sent',
          providerMessageId: 'smtp-report-1',
          attemptCount: 1,
          acceptedAt: '2026-07-10T10:00:00.000Z',
          recipientHash,
          recipientMasked: 'o***r@example.com',
          failureReason:
            'Previous error for [redacted-email] token=[redacted-secret]',
        },
      ],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('Owner@example.com');
    expect(serialized).not.toContain('provider-token');
    expect(serialized).not.toContain('provider-secret');
    expect(serialized).not.toContain('smtp-secret');
    expect(serialized).not.toContain('GoogleAccessId');
    expect(serialized).not.toContain('large-pdf-payload');
    expect(serialized).not.toContain('payload');
    expect(send).toHaveBeenCalledWith(
      { cmd: 'notification-deliveries.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        internalToken: 'test-internal-token',
      }),
    );
  });
});

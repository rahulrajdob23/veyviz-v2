import { createServer } from 'node:net';
import {
  clamAvConfigFromEnv,
  scanBufferWithClamAv,
  validateUploadDataUrl,
} from './upload-security';

const pdfPayload = Buffer.from('%PDF-1.7\n%Veyviz test\n', 'utf8').toString(
  'base64',
);
describe('upload security helpers', () => {
  it('accepts a PDF only when the content signature matches the declared type', () => {
    const validated = validateUploadDataUrl(
      `data:application/pdf;base64,${pdfPayload}`,
      'weekly-report.pdf',
      { allowedTypes: ['application/pdf'] },
    );

    expect(validated.contentType).toBe('application/pdf');
    expect(validated.extension).toBe('pdf');
  });

  it('rejects mismatched filename extensions', () => {
    expect(() =>
      validateUploadDataUrl(
        `data:application/pdf;base64,${pdfPayload}`,
        'weekly-report.png',
        { allowedTypes: ['application/pdf'] },
      ),
    ).toThrow(/extension mismatch/i);
  });

  it('rejects declared PDF types when the magic bytes do not match', () => {
    expect(() =>
      validateUploadDataUrl(
        `data:application/pdf;base64,${Buffer.from('not-a-pdf', 'utf8').toString('base64')}`,
        'weekly-report.pdf',
        { allowedTypes: ['application/pdf'] },
      ),
    ).toThrow(/content type mismatch/i);
  });

  it('skips scanning when ClamAV is not configured and scanning is optional', async () => {
    await expect(
      scanBufferWithClamAv(Buffer.from('test'), 'optional.txt', {
        required: false,
      }),
    ).resolves.toMatchObject({ status: 'skipped' });
  });

  it('streams uploads to ClamAV and rejects malware signatures', async () => {
    const server = createServer((socket) => {
      const chunks: Buffer[] = [];
      socket.on('data', (chunk) => {
        chunks.push(Buffer.from(chunk));
      });
      socket.on('end', () => {
        const request = Buffer.concat(chunks);
        expect(request.includes(Buffer.from('zINSTREAM\0', 'utf8'))).toBe(true);
        socket.write('stream: Eicar-Test-Signature FOUND\0');
        socket.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 3310;

    await expect(
      scanBufferWithClamAv(Buffer.from('X5O!P%@AP[4'), 'eicar.txt', {
        host: '127.0.0.1',
        port,
        timeoutMs: 2_000,
        required: true,
      }),
    ).rejects.toThrow(/Malware detected/i);

    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('builds strict ClamAV config from environment variables', () => {
    const config = clamAvConfigFromEnv({
      CLAMAV_HOST: 'clamav',
      CLAMAV_PORT: '3310',
      CLAMAV_TIMEOUT_MS: '5000',
      CLAMAV_REQUIRED: 'true',
    });

    expect(config).toEqual({
      host: 'clamav',
      port: 3310,
      timeoutMs: 5000,
      required: true,
    });
  });
});

import { NestFactory } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { bootstrapOperationsLedgerService, resolveOperationsLedgerTlsOptions } from './main';
import { LedgerTicketingTcpServer } from './ticketing-ledger-transport';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn() }));
jest.mock('./ticketing-ledger-transport', () => ({
  ...jest.requireActual('./ticketing-ledger-transport'), LedgerTicketingTcpServer: jest.fn(),
}));

describe('Operations Ledger internal TCP TLS', () => {
  beforeEach(() => { jest.mocked(readFileSync).mockReset(); });

  it('honours explicit owner disable and skips blank overrides', () => {
    expect(resolveOperationsLedgerTlsOptions({})).toBeUndefined();
    expect(resolveOperationsLedgerTlsOptions({ OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: 'false', INTERNAL_SERVICE_TLS_ENABLED: 'true' })).toBeUndefined();
    expect(resolveOperationsLedgerTlsOptions({ OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: ' ', INTERNAL_SERVICE_TLS_ENABLED: 'off' })).toBeUndefined();
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('loads the Ledger certificate and key with TLS 1.2 minimum', () => {
    jest.mocked(readFileSync).mockReturnValue(Buffer.from('test-asset'));
    expect(resolveOperationsLedgerTlsOptions({ INTERNAL_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_CERT_DIR: '/mounted-pki' })).toEqual({
      cert: Buffer.from('test-asset'), key: Buffer.from('test-asset'), minVersion: 'TLSv1.2',
    });
    expect(readFileSync).toHaveBeenNthCalledWith(1, '/mounted-pki/operations-ledger-service.crt');
    expect(readFileSync).toHaveBeenNthCalledWith(2, '/mounted-pki/operations-ledger-service.key');
  });

  it.each([
    { override: ' /ticketing-pki ', ticketingDirectory: '/ticketing-pki' },
    { override: undefined, ticketingDirectory: '/mounted-pki' },
  ])('keeps the original listener assets with dedicated directory $override', async ({ override, ticketingDirectory }) => {
    jest.mocked(LedgerTicketingTcpServer).mockClear();
    jest.mocked(readFileSync).mockImplementation(path => Buffer.from(String(path)));
    const app = {
      connectMicroservice: jest.fn().mockReturnValue({ useGlobalFilters: jest.fn() }),
      startAllMicroservices: jest.fn(), listen: jest.fn(),
    };
    const create = jest.spyOn(NestFactory, 'create').mockResolvedValue(app as never);
    const assets = (directory: string) => ({
      cert: Buffer.from(directory + '/operations-ledger-service.crt'),
      key: Buffer.from(directory + '/operations-ledger-service.key'),
      minVersion: 'TLSv1.2',
    });
    try {
      await bootstrapOperationsLedgerService({
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CERT_DIR: '/mounted-pki',
        OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
        OPERATIONS_LEDGER_TICKETING_TLS_CERT_DIR: override,
      });
      expect(LedgerTicketingTcpServer).toHaveBeenNthCalledWith(1, {
        host: '0.0.0.0', port: 7441, tlsOptions: assets(ticketingDirectory),
      }, 'ticketing');
      expect(LedgerTicketingTcpServer).toHaveBeenNthCalledWith(2, {
        host: '0.0.0.0', port: 7001, tlsOptions: assets('/mounted-pki'),
      }, 'existing');
      expect(app.listen).toHaveBeenCalledWith(3000, '0.0.0.0');
    } finally {
      create.mockRestore();
    }
  });

  it('fails closed on missing certificate material', () => {
    jest.mocked(readFileSync).mockImplementation(() => { throw new Error('missing certificate'); });
    expect(() => resolveOperationsLedgerTlsOptions({ OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: 'true' })).toThrow('missing certificate');
  });
});

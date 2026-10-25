import { readFileSync } from 'node:fs';
import { resolveOperationsLedgerTlsOptions } from './main';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn() }));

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

  it('fails closed on missing certificate material', () => {
    jest.mocked(readFileSync).mockImplementation(() => { throw new Error('missing certificate'); });
    expect(() => resolveOperationsLedgerTlsOptions({ OPERATIONS_LEDGER_SERVICE_TLS_ENABLED: 'true' })).toThrow('missing certificate');
  });
});

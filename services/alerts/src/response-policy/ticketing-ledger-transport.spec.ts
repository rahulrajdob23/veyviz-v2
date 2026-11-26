import { ClientProxyFactory } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { createTicketingLedgerTcpClient } from './ticketing-ledger-transport';

jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: { create: jest.fn() },
  Transport: { TCP: 0 },
}));
jest.mock('node:fs', () => ({ existsSync: jest.fn(), readFileSync: jest.fn() }));

const ledgerCaFile = '/run/ledger-ticketing-trust/ca.crt';
const defaultCaFile = process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
  '/run/internal-http-pki/internal-http-ca.crt';
const ledgerCa = Buffer.from('dedicated test CA');
const sharedCa = Buffer.from('shared test CA');

beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    NODE_ENV: 'test',
    OPERATIONS_LEDGER_TICKETING_TLS_ENABLED: 'true',
    OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
    OPERATIONS_LEDGER_TICKETING_CA_FILE: ledgerCaFile,
  });
  jest.mocked(existsSync).mockReturnValue(true);
  jest.mocked(readFileSync).mockImplementation(file =>
    file === ledgerCaFile ? ledgerCa : sharedCa);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

it('trusts the Ledger CA on the dedicated port and keeps the shared CA for other services', () => {
  createTicketingLedgerTcpClient();
  createInternalTcpClient({ hostEnvKeys: [], portEnvKeys: [], defaultHost: 'iam-service' });
  expect(readFileSync).toHaveBeenNthCalledWith(1, ledgerCaFile);
  expect(readFileSync).toHaveBeenNthCalledWith(2, defaultCaFile);
  expect(ClientProxyFactory.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
    options: expect.objectContaining({
      port: 7441,
      tlsOptions: { ca: [ledgerCa], minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'operations-ledger-service' },
    }),
  }));
  expect(ClientProxyFactory.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
    options: expect.objectContaining({
      tlsOptions: expect.objectContaining({ ca: [sharedCa], rejectUnauthorized: true, servername: 'iam-service' }),
    }),
  }));
});

it('refuses a missing configured Ledger CA before creating the dedicated client', () => {
  jest.mocked(existsSync).mockReturnValue(false);
  expect(() => createTicketingLedgerTcpClient()).toThrow('Internal service CA file is missing or unreadable');
  expect(ClientProxyFactory.create).not.toHaveBeenCalled();
});

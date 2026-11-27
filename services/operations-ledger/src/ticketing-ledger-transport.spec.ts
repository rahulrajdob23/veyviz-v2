import { Server as TlsServer } from 'node:tls';
import { LedgerTicketingTcpServer, resolveLedgerTicketingTlsPort } from './ticketing-ledger-transport';

const commands = [
  'operations.ledger.staff-workflow.routing-fact.read.v3',
  'operations.ledger.areas.routing-fact.read.v3',
  'operations.ledger.areas.routing-fact.attest.v3',
  'operations.ledger.tickets.open.lookup.v3',
  'operations.ledger.tickets.open.v3',
  'operations.ledger.command-tower.read.core.v3',
  'operations.ledger.tickets.claim-release.v3',
  'operations.ledger.tickets.action-facts.read.v3',
];

class InspectableServer extends LedgerTicketingTcpServer {
  get underlyingServer() { return this.server; }
}

describe('Ledger private Ticketing TCP', () => {
  it('leaves the private listener off until an explicit separate port is configured', () => {
    expect(resolveLedgerTicketingTlsPort(undefined, 7001, 3000)).toBeUndefined();
    expect(resolveLedgerTicketingTlsPort('7441', 7001, 3000)).toBe(7441);
    for (const invalid of ['7001', '3000', '80', '65536', '7001.5', 'unknown']) {
      expect(() => resolveLedgerTicketingTlsPort(invalid, 7001, 3000)).toThrow('separate unprivileged TCP port');
    }
  });

  it('uses a TLS server for the private listener and rejects plaintext configuration', () => {
    expect(() => new LedgerTicketingTcpServer({ port: 7441 }, 'ticketing')).toThrow('requires TLS');
    const listener = new InspectableServer({ port: 7441, tlsOptions: {} }, 'ticketing');
    expect(listener.underlyingServer).toBeInstanceOf(TlsServer);
  });

  it('routes the Ticketing and Core commands privately and leaves legacy handlers on the original listener', () => {
    const original = new LedgerTicketingTcpServer({ port: 7001 }, 'existing');
    const dedicated = new LedgerTicketingTcpServer({ port: 7441, tlsOptions: {} }, 'ticketing');
    const legacyCommands = ['operations.ledger.staff-workflow.read.v1', 'operations.ledger.command-tower.read.v3'];
    const handler = jest.fn();
    for (const server of [original, dedicated]) {
      for (const cmd of legacyCommands) server.addHandler({ cmd }, handler);
      for (const cmd of commands) server.addHandler({ cmd }, handler);
    }
    for (const cmd of commands) {
      expect(original.getHandlerByPattern(JSON.stringify({ cmd }))).toBeNull();
      expect(dedicated.getHandlerByPattern(JSON.stringify({ cmd }))).toBe(handler);
    }
    for (const cmd of legacyCommands) {
      expect(original.getHandlerByPattern(JSON.stringify({ cmd }))).toBe(handler);
      expect(dedicated.getHandlerByPattern(JSON.stringify({ cmd }))).toBeNull();
    }
    expect(dedicated.getHandlerByPattern(JSON.stringify({ cmd: commands[0], extra: true }))).toBeNull();
  });
});

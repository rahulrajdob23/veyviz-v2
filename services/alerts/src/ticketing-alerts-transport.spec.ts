import type { ServerTCP } from '@nestjs/microservices';
import { TICKETING_OPEN_RESERVATION_V3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { TICKET_INCIDENT_RESOLUTION_COMMAND_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { TICKETING_ROUTING_CONFIGURE_V3 } from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import { TICKETING_NATIVE_TYPE_CHOICES_READ_V3 } from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';
import { TICKETING_PUBLISHED_LIST_READ_V3 } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';
import { AlertsTicketingTcpServer } from './ticketing-alerts-transport';

describe('Alerts Ticketing TLS registration', () => {
  const primary = { host: '127.0.0.1', port: 7001 };
  const commands = [
    TICKETING_ROUTING_CONFIGURE_V3,
    TICKETING_OPEN_RESERVATION_V3.readReservation.command,
    'alerts.ledger.generic-task.opening.resolve.v1',
    'alerts.stats',
    TICKETING_OPEN_RESERVATION_V3.readNativeSource.command,
  ];
  const handler = jest.fn();
  const pattern = (cmd: string) => JSON.stringify({ cmd });
  const register = (server: AlertsTicketingTcpServer) => {
    for (const cmd of commands) server.addHandler({ cmd }, handler);
    return server;
  };

  it('keeps ordinary handlers on the original route and requires the dedicated listener for v3', () => {
    const server = register(new AlertsTicketingTcpServer(primary));
    expect(server.getHandlerByPattern(pattern(commands[0]))).toBeNull();
    expect(server.getHandlerByPattern(pattern(commands[1]))).toBeNull();
    expect(server.getHandlerByPattern(pattern(commands[2]))).toBe(handler);
    expect(server.getHandlerByPattern(pattern(commands[3]))).toBe(handler);
    expect(server.getHandlerByPattern(pattern(commands[4]))).toBeNull();
  });

  it('registers only Ticketing and the narrow existing reverse lookup on the TLS server', () => {
    const server = register(new AlertsTicketingTcpServer(primary, { ...primary, port: 7442, tlsOptions: {} }));
    const secure = Reflect.get(server, 'ticketing') as ServerTCP;
    for (const cmd of commands.slice(0, 3)) expect(secure.getHandlerByPattern(pattern(cmd))).toBe(handler);
    expect(secure.getHandlerByPattern(pattern(commands[3]))).toBeNull();
    expect(secure.getHandlerByPattern(pattern(commands[4]))).toBe(handler);
  });

  it.each([TICKETING_NATIVE_TYPE_CHOICES_READ_V3, TICKETING_PUBLISHED_LIST_READ_V3, TICKET_INCIDENT_RESOLUTION_COMMAND_V3])(
    'registers %s only on the dedicated TLS listener', cmd => {
      const bare = new AlertsTicketingTcpServer(primary);
      bare.addHandler({ cmd }, handler);
      expect(bare.getHandlerByPattern(pattern(cmd))).toBeNull();
      const withTls = new AlertsTicketingTcpServer(primary, { ...primary, port: 7442, tlsOptions: {} });
      withTls.addHandler({ cmd }, handler);
      const secure = Reflect.get(withTls, 'ticketing') as ServerTCP;
      expect(withTls.getHandlerByPattern(pattern(cmd))).toBeNull();
      expect(secure.getHandlerByPattern(pattern(cmd))).toBe(handler);
    },
  );

  it('refuses an incorrectly configured private listener before startup', () => {
    expect(() => new AlertsTicketingTcpServer(primary, { ...primary, port: 7442 })).toThrow('dedicated TLS port');
    expect(() => new AlertsTicketingTcpServer(primary, { ...primary, tlsOptions: {} })).toThrow('dedicated TLS port');
  });
});

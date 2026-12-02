import { ServerTCP, type TcpOptions } from '@nestjs/microservices';
import { TICKETING_OPEN_RESERVATION_V3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import { TICKETING_ROUTING_CONFIGURE_V3 } from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import { TICKET_INCIDENT_RESOLUTION_COMMAND_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { TICKETING_NATIVE_TYPE_CHOICES_READ_V3 } from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';

import { TICKETING_PUBLISHED_LIST_READ_V3 } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';

const privateCommands = [
  TICKET_INCIDENT_RESOLUTION_COMMAND_V3,
  TICKETING_PUBLISHED_LIST_READ_V3,
  TICKETING_OPEN_RESERVATION_V3.readReservation.command,
  TICKETING_OPEN_RESERVATION_V3.readNativeSource.command,
  TICKETING_ROUTING_CONFIGURE_V3,
  TICKETING_NATIVE_TYPE_CHOICES_READ_V3,
];
const ledgerOpeningCommand = 'alerts.ledger.generic-task.opening.resolve.v1';
type TcpServerOptions = NonNullable<TcpOptions['options']>;

export class AlertsTicketingTcpServer extends ServerTCP {
  private readonly privateRoutes = new Set(privateCommands.map(cmd => this.normalizePattern({ cmd })));
  private readonly ledgerOpeningRoute = this.normalizePattern({ cmd: ledgerOpeningCommand });
  private readonly ticketing?: ServerTCP;

  constructor(primary: TcpServerOptions, ticketing?: TcpServerOptions) {
    super(primary);
    if (!ticketing) return;
    if (!ticketing.tlsOptions || ticketing.port !== 7442 || ticketing.port === primary.port)
      throw new Error('Alerts Ticketing requires its dedicated TLS port');
    this.ticketing = new ServerTCP(ticketing);
  }

  override addHandler(...args: Parameters<ServerTCP['addHandler']>) {
    const pattern = this.normalizePattern(args[0]);
    const privateRoute = this.privateRoutes.has(pattern);
    if (privateRoute || pattern === this.ledgerOpeningRoute) this.ticketing?.addHandler(...args);
    if (!privateRoute) super.addHandler(...args);
  }

  override listen(callback: Parameters<ServerTCP['listen']>[0]) {
    if (!this.ticketing) return super.listen(callback);
    this.ticketing.listen(error => {
      if (error) callback(error);
      else super.listen(callback);
    });
  }

  override close() {
    this.ticketing?.close();
    super.close();
  }
}

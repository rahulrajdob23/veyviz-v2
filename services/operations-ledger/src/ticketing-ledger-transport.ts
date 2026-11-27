import { ServerTCP, TcpContext, type TcpOptions } from '@nestjs/microservices';
import { TLSSocket } from 'node:tls';
import { TICKETING_LEDGER_ADMISSION_V3 } from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import { TICKETING_OPEN_RESERVATION_V3 } from '@veyviz/contracts/dist/ticketing-open-reservation-v3';

const { open, routingArea, routingAreaAssertion, routingWorkflow } = TICKETING_LEDGER_ADMISSION_V3;
export const TICKETING_CLAIM_RELEASE_COMMAND_V3 = 'operations.ledger.tickets.claim-release.v3';
export const TICKETING_ACTION_FACTS_READ_V3 = 'operations.ledger.tickets.action-facts.read.v3';
export const TICKETING_CLOSE_COMMAND_V3 = 'operations.ledger.tickets.close.v3';
const privateCommands = [
  open, routingArea, routingAreaAssertion, routingWorkflow, TICKETING_OPEN_RESERVATION_V3.readOutcome.command,
  'operations.ledger.command-tower.read.core.v3', TICKETING_CLAIM_RELEASE_COMMAND_V3, TICKETING_ACTION_FACTS_READ_V3, TICKETING_CLOSE_COMMAND_V3,
];

export function resolveLedgerTicketingTlsPort(raw: string | undefined, primaryPort?: number, httpPort?: number) {
  const value = raw?.trim();
  if (!value) return undefined;
  const port = Number(value);
  if (!/^[1-9][0-9]{3,4}$/.test(value) || port < 1024 || port > 65535 || port === primaryPort || port === httpPort) {
    throw new Error('Ledger Ticketing TLS requires a separate unprivileged TCP port.');
  }
  return port;
}

export function isLedgerTicketingTlsContext(context: TcpContext | undefined, env: NodeJS.ProcessEnv) {
  if (!(context instanceof TcpContext)) return false;
  const socket = context.getSocketRef()?.netSocket;
  if (!(socket instanceof TLSSocket) || socket.encrypted !== true) return false;
  try {
    const port = resolveLedgerTicketingTlsPort(env.OPERATIONS_LEDGER_TICKETING_TLS_PORT);
    return port !== undefined && socket.localPort === port;
  } catch {
    return false;
  }
}

export class LedgerTicketingTcpServer extends ServerTCP {
  private readonly privateRoutes = new Set(privateCommands.map((cmd) => this.normalizePattern({ cmd })));

  constructor(options: NonNullable<TcpOptions['options']>, private readonly scope: 'existing' | 'ticketing') {
    if (scope === 'ticketing' && !options.tlsOptions) {
      throw new Error('Ledger Ticketing TCP requires TLS.');
    }
    super(options);
  }

  override addHandler(...args: Parameters<ServerTCP['addHandler']>) {
    const ticketing = this.privateRoutes.has(this.normalizePattern(args[0]));
    if (ticketing === (this.scope === 'ticketing')) super.addHandler(...args);
  }
}
